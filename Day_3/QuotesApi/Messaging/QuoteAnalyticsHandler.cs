using Microsoft.EntityFrameworkCore;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Messaging;

// Counts like events per quote.
public sealed class QuoteAnalyticsHandler(
    ApplicationDbContext dbContext,
    IClock clock) : IQuoteLikedHandler
{
    public string ConsumerName => "quote-analytics";

    public async Task ApplyAsync(
        QuoteLikedEvent quoteLiked,
        CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;

        // Incremented by the database, so concurrent events are not lost.
        var updated = await dbContext.QuoteAnalytics
            .Where(analytics => analytics.QuoteId == quoteLiked.QuoteId)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(
                        analytics => analytics.TotalLikeEvents,
                        analytics => analytics.TotalLikeEvents + 1)
                    .SetProperty(analytics => analytics.UpdatedAt, now),
                cancellationToken);

        // Two different first likes can both get here. The loser fails on the
        // primary key, rolls back completely and succeeds when redelivered.
        if (updated == 0)
        {
            dbContext.QuoteAnalytics.Add(
                new QuoteAnalytics(quoteLiked.QuoteId, 1, now));
        }
    }
}
