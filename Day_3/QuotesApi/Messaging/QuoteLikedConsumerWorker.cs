using Azure.Messaging.ServiceBus;
using QuotesApi.Data;

namespace QuotesApi.Messaging;

// Receives QuoteLiked events from one subscription. Each consumer has its own
// worker, so a failure in one does not affect the other's messages.
public sealed class QuoteLikedConsumerWorker<THandler>(
    ServiceBusClient client,
    string topicName,
    string subscriptionName,
    IServiceScopeFactory scopeFactory,
    TimeProvider timeProvider,
    ILogger<QuoteLikedConsumerWorker<THandler>> logger) : BackgroundService
    where THandler : class, IQuoteLikedHandler
{
    // Measured from when handling starts, so the wait always ends before the
    // processor stops renewing the message lock.
    public static readonly TimeSpan MaxDatabaseWait = TimeSpan.FromMinutes(4);
    public static readonly TimeSpan MaxLockRenewal = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan DatabaseCheckInterval = TimeSpan.FromSeconds(5);

    private static readonly TimeSpan MaxRetryDelay = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan SettleTimeout = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan RestartDelay = TimeSpan.FromSeconds(5);

    private static readonly string InstanceName =
        $"{Environment.MachineName}:{Environment.ProcessId}";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await RunProcessorAsync(stoppingToken);
                }
                catch (Exception exception) when (
                    !stoppingToken.IsCancellationRequested)
                {
                    // An unhandled exception here would stop the whole API.
                    logger.LogError(
                        exception,
                        "The consumer for {Subscription} stopped unexpectedly. It will be restarted.",
                        subscriptionName);

                    await Task.Delay(RestartDelay, timeProvider, stoppingToken);
                }
            }
        }
        catch (OperationCanceledException) when (
            stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }

        logger.LogInformation("Consumer for {Subscription} stopped.", subscriptionName);
    }

    private async Task RunProcessorAsync(CancellationToken stoppingToken)
    {
        await using var processor = client.CreateProcessor(
            topicName,
            subscriptionName,
            new ServiceBusProcessorOptions
            {
                ReceiveMode = ServiceBusReceiveMode.PeekLock,
                AutoCompleteMessages = false,
                MaxConcurrentCalls = 1,
                PrefetchCount = 0,
                MaxAutoLockRenewalDuration = MaxLockRenewal
            });

        processor.ProcessMessageAsync += HandleMessageAsync;
        processor.ProcessErrorAsync += LogProcessorErrorAsync;

        await processor.StartProcessingAsync(stoppingToken);

        logger.LogInformation(
            "Consumer for {Subscription} started on {Instance}.",
            subscriptionName,
            InstanceName);

        try
        {
            await Task.Delay(Timeout.Infinite, stoppingToken);
        }
        finally
        {
            // Cancels the message being handled and waits for its handler.
            await processor.StopProcessingAsync(CancellationToken.None);
        }
    }

    public async Task HandleMessageAsync(ProcessMessageEventArgs args)
    {
        var message = args.Message;
        QuoteLikedEvent quoteLiked;

        try
        {
            quoteLiked = QuoteLikedEvent.Parse(message.Body, message.MessageId);
        }
        catch (InvalidMessageException exception)
        {
            await DeadLetterAsync(args, exception);
            return;
        }

        // Not disposed, because the SDK could still raise the event as we return.
        var lockLost = new CancellationTokenSource();
        Task OnLockLostAsync(MessageLockLostEventArgs _) => lockLost.CancelAsync();

        args.MessageLockLostAsync += OnLockLostAsync;

        try
        {
            await HandleValidMessageAsync(args, quoteLiked, lockLost.Token);
        }
        finally
        {
            args.MessageLockLostAsync -= OnLockLostAsync;
        }
    }

    private async Task HandleValidMessageAsync(
        ProcessMessageEventArgs args,
        QuoteLikedEvent quoteLiked,
        CancellationToken lockLost)
    {
        var message = args.Message;

        // Stop work on shutdown, and at once if another instance may now hold
        // the message because its lock was lost.
        using var stopping = CancellationTokenSource.CreateLinkedTokenSource(
            args.CancellationToken,
            lockLost);

        try
        {
            var applied = await ProcessAsync(quoteLiked, stopping.Token);

            if (applied is null)
            {
                await AbandonAsync(args);
                return;
            }

            logger.LogInformation(
                "{Subscription} message {MessageId}, delivery {DeliveryCount}, {Outcome} by {Instance}",
                subscriptionName,
                message.MessageId,
                message.DeliveryCount,
                applied.Value ? "processed" : "skipped as a duplicate",
                InstanceName);
        }
        catch (OperationCanceledException) when (stopping.IsCancellationRequested)
        {
            if (lockLost.IsCancellationRequested)
            {
                logger.LogWarning(
                    "{Subscription} lost the lock on message {MessageId}. It will be delivered again.",
                    subscriptionName,
                    message.MessageId);
                return;
            }

            await AbandonAsync(args);
            return;
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "{Subscription} failed to process message {MessageId} on delivery {DeliveryCount}",
                subscriptionName,
                message.MessageId,
                message.DeliveryCount);

            await DelayBeforeAbandonAsync(message.DeliveryCount, stopping.Token);

            if (!lockLost.IsCancellationRequested)
                await AbandonAsync(args);

            return;
        }

        // Reached only after the database transaction has committed.
        await CompleteAsync(args);
    }

    // Returns null when the database stayed unavailable for the whole wait.
    private async Task<bool?> ProcessAsync(
        QuoteLikedEvent quoteLiked,
        CancellationToken cancellationToken)
    {
        var startedAt = timeProvider.GetTimestamp();

        while (true)
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();

                return await scope.ServiceProvider
                    .GetRequiredService<IdempotentMessageProcessor>()
                    .ProcessAsync(
                        scope.ServiceProvider.GetRequiredService<THandler>(),
                        quoteLiked,
                        cancellationToken);
            }
            catch (Exception exception) when (
                !cancellationToken.IsCancellationRequested)
            {
                // With a reachable database this is an ordinary failure.
                if (await CanConnectAsync(cancellationToken))
                    throw;

                logger.LogWarning(
                    exception,
                    "{Subscription} cannot reach the database. Holding message {MessageId}.",
                    subscriptionName,
                    quoteLiked.MessageId);
            }

            // Abandoned messages return at once, so an outage would quickly use up
            // every delivery and dead-letter valid messages. Hold this one instead.
            do
            {
                if (timeProvider.GetElapsedTime(startedAt) + DatabaseCheckInterval
                    > MaxDatabaseWait)
                {
                    logger.LogError(
                        "{Subscription} is abandoning message {MessageId} because the database is still unavailable.",
                        subscriptionName,
                        quoteLiked.MessageId);
                    return null;
                }

                await Task.Delay(DatabaseCheckInterval, timeProvider, cancellationToken);
            }
            while (!await CanConnectAsync(cancellationToken));
        }
    }

    private async Task<bool> CanConnectAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await dbContext.Database.CanConnectAsync(cancellationToken);
    }

    // 1, 2, 4, then 8 seconds, so a short problem does not use every delivery.
    private async Task DelayBeforeAbandonAsync(
        int deliveryCount,
        CancellationToken cancellationToken)
    {
        var seconds = Math.Min(
            Math.Pow(2, Math.Clamp(deliveryCount - 1, 0, 10)),
            MaxRetryDelay.TotalSeconds);

        try
        {
            await Task.Delay(TimeSpan.FromSeconds(seconds), timeProvider, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // Shutdown or lost lock: do not wait any longer.
        }
    }

    private Task CompleteAsync(ProcessMessageEventArgs args) =>
        SettleAsync(args, "complete", token =>
            args.CompleteMessageAsync(args.Message, token));

    private Task AbandonAsync(ProcessMessageEventArgs args) =>
        SettleAsync(args, "abandon", token =>
            args.AbandonMessageAsync(args.Message, cancellationToken: token));

    private Task DeadLetterAsync(
        ProcessMessageEventArgs args,
        InvalidMessageException exception)
    {
        logger.LogError(
            "{Subscription} is dead-lettering message {MessageId}: {Reason}. {Description}",
            subscriptionName,
            args.Message.MessageId,
            exception.Reason,
            exception.Message);

        return SettleAsync(args, "dead-letter", token =>
            args.DeadLetterMessageAsync(
                args.Message, exception.Reason, exception.Message, token));
    }

    // Uses its own time limit, so a finished message can still be settled during
    // shutdown. If settling fails, the lock expires and the message is delivered
    // again. A message that was already processed is then skipped as a duplicate.
    private async Task SettleAsync(
        ProcessMessageEventArgs args,
        string action,
        Func<CancellationToken, Task> settle)
    {
        using var timeout = new CancellationTokenSource(SettleTimeout);

        try
        {
            await settle(timeout.Token);
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "{Subscription} could not {Action} message {MessageId}. It will be delivered again.",
                subscriptionName,
                action,
                args.Message.MessageId);
        }
    }

    private Task LogProcessorErrorAsync(ProcessErrorEventArgs args)
    {
        logger.LogError(
            args.Exception,
            "Service Bus error in {Subscription} during {ErrorSource}",
            subscriptionName,
            args.ErrorSource);

        return Task.CompletedTask;
    }
}
