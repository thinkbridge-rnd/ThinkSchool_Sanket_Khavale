namespace QuotesApi.BackgroundJobs;

public interface ICollectionExportProcessor
{
    Task<byte[]> ProcessAsync(
        CollectionExportJob job,
        CancellationToken cancellationToken);
}