using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace QuotesApi.BackgroundJobs;

public sealed class CollectionExportWorker : BackgroundService
{
    private readonly ICollectionExportQueue _queue;
    private readonly ICollectionExportJobStore _jobStore;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<CollectionExportWorker> _logger;
    public CollectionExportWorker(
        ICollectionExportQueue queue,
        ICollectionExportJobStore jobStore,
        IServiceScopeFactory scopeFactory,
        ILogger<CollectionExportWorker> logger)
    {
        _queue = queue;
        _jobStore = jobStore;
        _scopeFactory = scopeFactory;
        _logger = logger;
    }
    protected override async Task ExecuteAsync(
        CancellationToken stoppingToken)
    {
        _logger.LogInformation("Collection export worker started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            CollectionExportJob job;
            try
            {
                job = await _queue.DequeueAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (
                stoppingToken.IsCancellationRequested)
            {
                break;
            }
            if (!_jobStore.TryMarkProcessing(
                job.JobId,
                DateTimeOffset.UtcNow))
            {
                _logger.LogWarning(
                    "Could not mark export job {JobId} as Processing.",
                    job.JobId);

                continue;
            }
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();
                var processor = scope.ServiceProvider
                    .GetRequiredService<ICollectionExportProcessor>();
                var fileContent = await processor.ProcessAsync(
                    job,
                    stoppingToken);
                if (!_jobStore.TryComplete(
                    job.JobId,
                    fileContent,
                    DateTimeOffset.UtcNow))
                {
                    _logger.LogWarning("Could not mark export job {JobId} as Completed.", job.JobId);
                    continue;
                }
                _logger.LogInformation(
                    "Export job {JobId} completed.",
                    job.JobId);
            }
            catch (OperationCanceledException) when (
                stoppingToken.IsCancellationRequested)
            {
                _logger.LogInformation(
                    "Export job {JobId} cancelled during shutdown.",
                    job.JobId);

                break;
            }
            catch (Exception exception)
            {
                _logger.LogError(
                    exception,
                    "Export job {JobId} failed.",
                    job.JobId);
                _jobStore.TryFail(
                    job.JobId,
                    "Export failed.",
                    DateTimeOffset.UtcNow);
            }
        }
        _logger.LogInformation("Collection export worker stopped.");
    }
}