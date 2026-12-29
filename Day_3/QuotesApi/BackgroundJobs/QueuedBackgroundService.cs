
using Microsoft.Extensions.Hosting;

namespace QuotesApi.BackgroundJobs;

public sealed class QueuedBackgroundService : BackgroundService
{
    private readonly IBackgroundTaskQueue _taskQueue;
    private readonly ILogger<QueuedBackgroundService> _logger;

    public QueuedBackgroundService(
        IBackgroundTaskQueue taskQueue,
        ILogger<QueuedBackgroundService> logger)
    {
        _taskQueue = taskQueue;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(
        CancellationToken stoppingToken)
    {
        _logger.LogInformation("Background worker started.");

        while (!stoppingToken.IsCancellationRequested) // The worker continues until the host requests shutdown
        {
            Func<CancellationToken, Task> workItem;

            try
            {
                workItem = await _taskQueue.DequeueAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (
                stoppingToken.IsCancellationRequested)
            {
                break;
            }
            // Ordinary job failures are logged, and the worker continues to the next job. Shutdown cancellation exits the loop.
            try
            {
                await workItem(stoppingToken);
            }
            catch (OperationCanceledException) when (
                stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                _logger.LogError(
                    exception,
                    "Error occurred while executing a background job.");
            }
        }

        _logger.LogInformation("Background worker stopped.");
    }
}
