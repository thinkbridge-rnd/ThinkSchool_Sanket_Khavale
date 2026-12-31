
using Microsoft.EntityFrameworkCore;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Repositories;

public sealed class QuoteLikeRepository(
    ApplicationDbContext dbContext,
    ILogger<QuoteLikeRepository> logger) : IQuoteLikeRepository
{
    public async Task<bool> UserExistsAsync(
        int userId,
        CancellationToken cancellationToken)
    {
        return await dbContext.Users
            .AnyAsync(user => user.Id == userId, cancellationToken);
    }

    public async Task<bool> QuoteExistsAsync(
        int quoteId,
        CancellationToken cancellationToken)
    {
        // Global query filter excludes soft-deleted quotes.
        return await dbContext.Quotes
            .AnyAsync(quote => quote.Id == quoteId, cancellationToken);
    }

    public async Task<bool> LikeExistsAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken)
    {
        return await dbContext.QuoteLikes
            .AnyAsync(
                like => like.QuoteId == quoteId &&
                        like.UserId == userId,
                cancellationToken);
    }

    public async Task AddLikeAsync(
        QuoteLike like,
        CancellationToken cancellationToken)
    {
        dbContext.QuoteLikes.Add(like);

        // Saved by the same SaveChangesAsync, so the like and its event are
        // committed together or not at all.
        dbContext.OutboxMessages.Add(OutboxMessage.ForQuoteLiked(like));

        await dbContext.SaveChangesAsync(cancellationToken);

        logger.LogInformation(
            "User {UserId} liked quote {QuoteId}",
            like.UserId,
            like.QuoteId);
    }

    public async Task<bool> RemoveLikeAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken)
    {
        var like = await dbContext.QuoteLikes
            .FirstOrDefaultAsync(
                item => item.QuoteId == quoteId &&
                        item.UserId == userId,
                cancellationToken);

        if (like is null)
            return false;

        dbContext.QuoteLikes.Remove(like);

        await dbContext.SaveChangesAsync(cancellationToken);

        logger.LogInformation(
            "User {UserId} unliked quote {QuoteId}",
            userId,
            quoteId);

        return true;
    }

    public async Task<int> GetLikeCountAsync(
        int quoteId,
        CancellationToken cancellationToken)
    {
        return await dbContext.QuoteLikes
            .CountAsync(
                like => like.QuoteId == quoteId,
                cancellationToken);
    }

    public async Task<IReadOnlySet<int>> GetLikedQuoteIdsAsync(
        int userId,
        IReadOnlyCollection<int> quoteIds,
        CancellationToken cancellationToken)
    {
        var likedQuoteIds = await dbContext.QuoteLikes
            .AsNoTracking()
            .Where(like =>
                like.UserId == userId &&
                quoteIds.Contains(like.QuoteId))
            .Select(like => like.QuoteId)
            .ToListAsync(cancellationToken);

        return likedQuoteIds.ToHashSet();
    }
}
