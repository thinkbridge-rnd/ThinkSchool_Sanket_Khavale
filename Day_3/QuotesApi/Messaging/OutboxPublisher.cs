using Azure.Messaging.ServiceBus;
using Microsoft.EntityFrameworkCore;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Messaging;

// Sends pending outbox rows to Service Bus. Delivery is at least once: a crash
// after the broker accepts a message, but before the row is marked, sends it
// again with the same MessageId.
public sealed class OutboxPublisher(
    ApplicationDbContext dbContext,
    ServiceBusSender sender,
    IClock clock,
    ILogger<OutboxPublisher> logger)
{
    public const int BatchSize = 20;

    private const int ErrorLogThreshold = 10;
    private const int MaxMarkPublishedTries = 3;

    // A send must finish well before its claim expires, otherwise another
    // publisher could take the row while the first send is still running.
    public static readonly TimeSpan ClaimDuration = TimeSpan.FromSeconds(60);
    public static readonly TimeSpan SendTimeout = TimeSpan.FromSeconds(30);

    public static readonly TimeSpan MaxRetryDelay = TimeSpan.FromMinutes(5);

    private static readonly TimeSpan FirstRetryDelay = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan RecordResultTimeout = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan MarkPublishedRetryDelay = TimeSpan.FromMilliseconds(250);

    private static readonly string InstanceName =
        $"{Environment.MachineName}:{Environment.ProcessId}";

    /// <summary>
    /// Publishes up to one batch of due rows. Returns true when the batch was
    /// full and nothing failed, meaning more rows may already be waiting.
    /// </summary>
    public async Task<bool> PublishDueAsync(CancellationToken cancellationToken)
    {
        var dueIds = await GetDueIdsAsync(cancellationToken);

        foreach (var id in dueIds)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var claimedUntil = await TryClaimAsync(id, cancellationToken);

            if (claimedUntil is null)
                continue;

            // A failure usually means the broker or database is unavailable, so
            // end the pass. The failed row is delayed and cannot block the rest.
            if (!await PublishClaimedAsync(id, claimedUntil.Value, cancellationToken))
                return false;
        }

        return dueIds.Count == BatchSize;
    }

    // Only a list of candidates. A row may be sent only after it is claimed.
    public async Task<IReadOnlyList<long>> GetDueIdsAsync(
        CancellationToken cancellationToken)
    {
        var now = clock.UtcNow.UtcDateTime;

        return await dbContext.OutboxMessages
            .Where(message =>
                message.PublishedAtUtc == null &&
                message.NextAttemptAtUtc <= now)
            .OrderBy(message => message.Id)
            .Select(message => message.Id)
            .Take(BatchSize)
            .ToListAsync(cancellationToken);
    }

    /// <summary>
    /// Claims one due row with a single atomic UPDATE. Returns the claim's expiry,
    /// or null when the row is published, not due or held by another publisher.
    /// The expiry also identifies the claim: a row can be claimed again only after
    /// it passes, so every later claim on that row has a later value.
    /// </summary>
    public async Task<DateTime?> TryClaimAsync(
        long id,
        CancellationToken cancellationToken)
    {
        var now = clock.UtcNow.UtcDateTime;
        var claimedUntil = now + ClaimDuration;

        var claimed = await dbContext.OutboxMessages
            .Where(message =>
                message.Id == id &&
                message.PublishedAtUtc == null &&
                message.NextAttemptAtUtc <= now)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(message => message.NextAttemptAtUtc, claimedUntil)
                    .SetProperty(
                        message => message.AttemptCount,
                        message => message.AttemptCount + 1),
                cancellationToken);

        return claimed == 1 ? claimedUntil : null;
    }

    // Doubles from 5 seconds up to 5 minutes. Jitter (0 to 1) only shortens the
    // delay, by up to 20%, so the 5-minute cap is never exceeded.
    public static TimeSpan GetRetryDelay(int attemptCount, double jitter)
    {
        // Capping the exponent avoids overflow after many attempts.
        var exponent = Math.Clamp(attemptCount - 1, 0, 10);
        var seconds = Math.Min(
            FirstRetryDelay.TotalSeconds * Math.Pow(2, exponent),
            MaxRetryDelay.TotalSeconds);

        return TimeSpan.FromSeconds(seconds * (1 - 0.2 * jitter));
    }

    private async Task<bool> PublishClaimedAsync(
        long id,
        DateTime claimedUntil,
        CancellationToken cancellationToken)
    {
        var message = await HeldClaim(id, claimedUntil)
            .AsNoTracking()
            .SingleOrDefaultAsync(cancellationToken);

        // A slow database can use up the claim. Do not start a send that could
        // still be running when the claim expires.
        if (message is null ||
            clock.UtcNow.UtcDateTime + SendTimeout >= claimedUntil)
        {
            logger.LogWarning(
                "Outbox message {OutboxId} was not sent by {Instance} because too little of its claim was left",
                id,
                InstanceName);

            return false;
        }

        try
        {
            await SendAsync(message, cancellationToken);
        }
        catch (OperationCanceledException) when (
            cancellationToken.IsCancellationRequested)
        {
            // Shutdown. The broker may have accepted the message, so leave the
            // claim to expire and let the row be sent again.
            throw;
        }
        catch (Exception exception)
        {
            await RecordFailureAsync(message, claimedUntil, exception);
            return false;
        }

        return await MarkPublishedAsync(message, claimedUntil);
    }

    private async Task SendAsync(
        OutboxMessage message,
        CancellationToken cancellationToken)
    {
        // The stored identity and payload are sent unchanged on every retry.
        var serviceBusMessage = new ServiceBusMessage(message.Payload)
        {
            MessageId = message.MessageId.ToString(),
            Subject = message.EventType,
            ContentType = "application/json"
        };

        using var timeout = CancellationTokenSource
            .CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(SendTimeout);

        try
        {
            await sender.SendMessageAsync(serviceBusMessage, timeout.Token);
        }
        catch (OperationCanceledException exception) when (
            !cancellationToken.IsCancellationRequested)
        {
            throw new TimeoutException(
                $"Service Bus did not accept the message within {SendTimeout.TotalSeconds} seconds.",
                exception);
        }
    }

    // Uses its own time limit instead of the shutdown token: the message has been
    // sent, so recording that during shutdown avoids a needless duplicate.
    private async Task<bool> MarkPublishedAsync(
        OutboxMessage message,
        DateTime claimedUntil)
    {
        using var timeout = new CancellationTokenSource(RecordResultTimeout);

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var publishedAt = clock.UtcNow.UtcDateTime;

                var updated = await HeldClaim(message.Id, claimedUntil)
                    .ExecuteUpdateAsync(
                        setters => setters
                            .SetProperty(row => row.PublishedAtUtc, publishedAt)
                            .SetProperty(row => row.LastError, (string?)null),
                        timeout.Token);

                if (updated == 1)
                {
                    logger.LogInformation(
                        "Published outbox message {OutboxId} with MessageId {MessageId} on attempt {AttemptCount} from {Instance}",
                        message.Id,
                        message.MessageId,
                        message.AttemptCount,
                        InstanceName);
                }
                else
                {
                    LogClaimLost(message);
                }

                return true;
            }
            catch (Exception exception)
            {
                if (attempt < MaxMarkPublishedTries &&
                    !timeout.IsCancellationRequested)
                {
                    await Task.Delay(MarkPublishedRetryDelay);
                    continue;
                }

                logger.LogError(
                    exception,
                    "Outbox message {OutboxId} with MessageId {MessageId} was sent but could not be marked as published. It will be sent again with the same MessageId",
                    message.Id,
                    message.MessageId);

                return false;
            }
        }
    }

    private async Task RecordFailureAsync(
        OutboxMessage message,
        DateTime claimedUntil,
        Exception sendException)
    {
        var retryDelay = GetRetryDelay(
            message.AttemptCount,
            Random.Shared.NextDouble());

        logger.Log(
            message.AttemptCount >= ErrorLogThreshold
                ? LogLevel.Error
                : LogLevel.Warning,
            sendException,
            "Publishing outbox message {OutboxId} with MessageId {MessageId} failed on attempt {AttemptCount} from {Instance}. Next attempt in {RetryDelay}",
            message.Id,
            message.MessageId,
            message.AttemptCount,
            InstanceName,
            retryDelay);

        var error = $"{sendException.GetType().Name}: {sendException.Message}";

        if (error.Length > OutboxMessage.MaxLastErrorLength)
            error = error[..OutboxMessage.MaxLastErrorLength];

        var nextAttemptAt = clock.UtcNow.UtcDateTime + retryDelay;
        using var timeout = new CancellationTokenSource(RecordResultTimeout);

        try
        {
            var updated = await HeldClaim(message.Id, claimedUntil)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(row => row.NextAttemptAtUtc, nextAttemptAt)
                        .SetProperty(row => row.LastError, error),
                    timeout.Token);

            if (updated == 0)
                LogClaimLost(message);
        }
        catch (Exception exception)
        {
            // The row becomes due again when its claim expires.
            logger.LogError(
                exception,
                "Could not record the publishing failure of outbox message {OutboxId}",
                message.Id);
        }
    }

    // Matches the row only while this exact claim is still in place, so a stale
    // publisher cannot change a row that another publisher has since claimed.
    private IQueryable<OutboxMessage> HeldClaim(long id, DateTime claimedUntil) =>
        dbContext.OutboxMessages.Where(message =>
            message.Id == id &&
            message.PublishedAtUtc == null &&
            message.NextAttemptAtUtc == claimedUntil);

    private void LogClaimLost(OutboxMessage message) =>
        logger.LogWarning(
            "{Instance} no longer holds the claim on outbox message {OutboxId} with MessageId {MessageId}, so its result was not recorded",
            InstanceName,
            message.Id,
            message.MessageId);
}
