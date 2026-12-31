namespace QuotesApi.Caching;

public sealed record CachedQuote(
    int Id,
    string Author,
    string Text,
    int LikeCount);

public sealed record CachedQuotePage(
    IReadOnlyList<CachedQuote> Items,
    int Page,
    int Size,
    int TotalCount);