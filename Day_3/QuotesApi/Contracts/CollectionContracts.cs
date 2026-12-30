namespace QuotesApi.Contracts;

public sealed record CreateCollectionRequest(string Name);

public sealed record AddCollectionItemRequest(
    int QuoteId
);

public sealed record CollectionItemResponse(
    int QuoteId,
    DateTime AddedAt
);

public sealed record CollectionResponse(
    int Id,
    string Name,
    int OwnerId,
    IReadOnlyCollection<CollectionItemResponse> Items
);
public sealed record CreateCollectionExportResponse(
    Guid JobId,
    string Status);
public sealed record CollectionExportJobResponse(
    Guid JobId,
    int CollectionId,
    string Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? StartedAt,
    DateTimeOffset? CompletedAt,
    string? ErrorMessage);