namespace QuotesApi.Models;

public sealed class QuoteAnalytics
{
    public int QuoteId { get; private set; }

    // Counts like events, not current likes: unlikes are not published.
    public long TotalLikeEvents { get; private set; }

    public DateTimeOffset UpdatedAt { get; private set; }

    private QuoteAnalytics()
    {
        // Required by EF Core.
    }

    public QuoteAnalytics(
        int quoteId,
        long totalLikeEvents,
        DateTimeOffset updatedAt)
    {
        QuoteId = quoteId;
        TotalLikeEvents = totalLikeEvents;
        UpdatedAt = updatedAt;
    }
}
