namespace QuotesApi.BackgroundJobs;

public interface ICollectionExportJobStore
{
    bool TryAdd(CollectionExportJobState state);
    CollectionExportJobState? Get(Guid jobId);
    bool TryMarkProcessing(Guid jobId, DateTimeOffset startedAt);
    bool TryComplete(
        Guid jobId,
        byte[] fileContent,
        DateTimeOffset completedAt);
    bool TryFail(
        Guid jobId,
        string errorMessage,
        DateTimeOffset completedAt);
    byte[]? GetFileContent(Guid jobId);
    bool TryRemovePending(Guid jobId);
}