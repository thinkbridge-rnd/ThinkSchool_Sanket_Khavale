using QuotesApi.Models;
using QuotesApi.Caching;

namespace QuotesApi.Repositories;

public interface IQuoteRepository
{
    Task<(IReadOnlyList<QuoteReadModel> Items, int TotalCount)> GetPageAsync(
        int page,
        int size,
        int? currentUserId,
        CancellationToken cancellationToken);

    Task<Quote?> GetByIdAsync(int id, CancellationToken cancellationToken);
    Task<QuoteReadModel?> GetReadByIdAsync(
        int id,
        int? currentUserId,
        CancellationToken cancellationToken);
    Task<Quote> CreateAsync(Quote quote, CancellationToken cancellationToken);
    Task<bool> DeleteAsync(int id, CancellationToken cancellationToken);

    /// <summary>Changes the author of a quote. Returns null when the quote does not exist.</summary>
    Task<Result<Quote>?> UpdateAuthorAsync(int id, string author, CancellationToken cancellationToken);

    Task<CachedQuotePage> GetPublicPageAsync(int page, int size, CancellationToken cancellationToken);
}
