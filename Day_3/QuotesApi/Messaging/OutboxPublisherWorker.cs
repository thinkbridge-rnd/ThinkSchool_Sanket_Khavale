namespace QuotesApi.Messaging;

public sealed class OutboxPublisherWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<OutboxPublisherWorker> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(2);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("Outbox publisher started.");

        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                if (!await RunPassAsync(stoppingToken))
                    await Task.Delay(PollInterval, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (
            stoppingToken.IsCancellationRequested)
        {
            // Normal shutdown.
        }

        logger.LogInformation("Outbox publisher stopped.");
    }

    private async Task<bool> RunPassAsync(CancellationToken stoppingToken)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var publisher = scope.ServiceProvider
                .GetRequiredService<OutboxPublisher>();

            return await publisher.PublishDueAsync(stoppingToken);
        }
        catch (Exception exception) when (
            !stoppingToken.IsCancellationRequested)
        {
            // An unhandled exception here would stop the whole API.
            logger.LogError(
                exception,
                "Outbox publishing pass failed. It will be tried again.");

            return false;
        }
    }
}
