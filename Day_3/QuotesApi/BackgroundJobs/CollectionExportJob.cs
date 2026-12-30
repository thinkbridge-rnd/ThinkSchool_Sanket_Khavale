namespace QuotesApi.BackgroundJobs;

public sealed record CollectionExportJob(
    Guid JobId,
    int CollectionId,
    int OwnerId);