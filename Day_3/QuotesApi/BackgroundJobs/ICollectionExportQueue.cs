namespace QuotesApi.BackgroundJobs;

public interface ICollectionExportQueue
{
    bool TryEnqueue(CollectionExportJob job);

    ValueTask<CollectionExportJob> DequeueAsync(
        CancellationToken cancellationToken);
}