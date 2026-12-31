
using QuotesApi.Abstractions;
using QuotesApi.Models;
using QuotesApi.Repositories;
using QuotesApi.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace QuotesApi.Services;

public sealed class QuoteLikeService(
        IQuoteLikeRepository repository,
        IClock clock,
        QuotePageCacheService cacheService,
        ILogger<QuoteLikeService> logger) : IQuoteLikeService
{

    public async Task<bool> LikeAsync(
    int quoteId,
    int userId,
    CancellationToken cancellationToken)
    {
        await ValidateUserAndQuoteAsync(
            quoteId, userId, cancellationToken);

        var alreadyLiked = await repository.LikeExistsAsync(
            quoteId, userId, cancellationToken);

        if (alreadyLiked)
            return false;

        var like = new QuoteLike(
            quoteId,
            userId,
            clock.UtcNow);

        try
        {
            await repository.AddLikeAsync(like, cancellationToken);
        }
        catch (DbUpdateException ex) when (ex.IsUniqueConstraintViolation())
        {
            // Another concurrent request inserted the same like.
            return false;
        }

        try
        {
            await cacheService.InvalidateAsync(CancellationToken.None);
        }
        catch (Exception ex)
        {
            // The database insert succeeded. Don't report the operation as failed.
            // Cache entries will eventually expire.
            logger.LogError(
                ex,
                "Like was saved for Quote {QuoteId}, User {UserId}, but cache invalidation failed",
                quoteId,
                userId);
        }

        return true;
    }


    public async Task<bool> UnlikeAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken)
    {
        await ValidateUserAndQuoteAsync(
            quoteId, userId, cancellationToken);
        var removed = await repository.RemoveLikeAsync(
            quoteId,
            userId,
            cancellationToken);
        if (!removed)
            return false;
        try
        {
            await cacheService.InvalidateAsync(CancellationToken.None);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "Like was removed for Quote {QuoteId}, User {UserId}, but cache invalidation failed",
                quoteId,
                userId);
        }
        return true;
    }

    public async Task<QuoteLikeStatus?> GetStatusAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken)
    {
        await ValidateUserAsync(userId, cancellationToken);

        var quoteExists = await repository.QuoteExistsAsync(
            quoteId, cancellationToken);

        if (!quoteExists)
            return null;

        var likeCount = await repository.GetLikeCountAsync(
            quoteId, cancellationToken);

        var isLiked = await repository.LikeExistsAsync(
            quoteId, userId, cancellationToken);

        return new QuoteLikeStatus(likeCount, isLiked);
    }

    private async Task ValidateUserAndQuoteAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken)
    {
        await ValidateUserAsync(userId, cancellationToken);

        var quoteExists = await repository.QuoteExistsAsync(
            quoteId, cancellationToken);

        if (!quoteExists)
            throw new KeyNotFoundException("Quote not found.");
    }

    private async Task ValidateUserAsync(
        int userId,
        CancellationToken cancellationToken)
    {
        var userExists = await repository.UserExistsAsync(
            userId, cancellationToken);

        if (!userExists)
            throw new UnauthorizedAccessException("User not found.");
    }
}
