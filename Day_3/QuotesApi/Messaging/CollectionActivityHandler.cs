using Microsoft.EntityFrameworkCore;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Messaging;

// Records an activity for each of the user's collections that contains the quote.
// Membership is evaluated now, when the event is processed, not when the quote was
// liked: a quote removed in between gives no activity, and one added in between does.
public sealed class CollectionActivityHandler(
    ApplicationDbContext dbContext,
    IClock clock) : IQuoteLikedHandler
{
    public string ConsumerName => "collection-activity";

    public async Task ApplyAsync(
        QuoteLikedEvent quoteLiked,
        CancellationToken cancellationToken)
    {
        var collectionIds = await dbContext.Collections
            .Where(collection =>
                collection.OwnerId == quoteLiked.UserId &&
                collection.Items.Any(item => item.QuoteId == quoteLiked.QuoteId))
            .Select(collection => collection.Id)
            .ToListAsync(cancellationToken);

        var createdAt = clock.UtcNow;

        dbContext.CollectionActivities.AddRange(collectionIds.Select(collectionId =>
            new CollectionActivity(
                collectionId,
                quoteLiked.QuoteId,
                quoteLiked.UserId,
                quoteLiked.EventType,
                quoteLiked.MessageId,
                occurredAt: quoteLiked.LikedAt,
                createdAt)));
    }
}
