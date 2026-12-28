namespace QuotesApi.BackgroundJobs;

public sealed record CollectionExportJobState(
    Guid JobId,
    int CollectionId,
    int OwnerId,
    CollectionExportStatus Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? StartedAt,
    DateTimeOffset? CompletedAt,
    string? ErrorMessage);