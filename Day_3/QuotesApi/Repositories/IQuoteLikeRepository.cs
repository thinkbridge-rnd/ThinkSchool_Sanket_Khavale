
using QuotesApi.Models;

namespace QuotesApi.Repositories;

public interface IQuoteLikeRepository
{
    Task<bool> UserExistsAsync(
        int userId,
        CancellationToken cancellationToken);

    Task<bool> QuoteExistsAsync(
        int quoteId,
        CancellationToken cancellationToken);

    Task<bool> LikeExistsAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken);

    Task AddLikeAsync(
        QuoteLike like,
        CancellationToken cancellationToken);

    Task<bool> RemoveLikeAsync(
        int quoteId,
        int userId,
        CancellationToken cancellationToken);

    Task<int> GetLikeCountAsync(
        int quoteId,
        CancellationToken cancellationToken);
    Task<IReadOnlySet<int>> GetLikedQuoteIdsAsync(
        int userId,
        IReadOnlyCollection<int> quoteIds,
        CancellationToken cancellationToken);
}
