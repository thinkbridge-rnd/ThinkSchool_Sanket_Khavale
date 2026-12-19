using QuotesApi.Models;

namespace QuotesApi.Repositories;

public interface IDapperQuoteRepository
{
    Task<(IReadOnlyList<QuoteReadModel> Items, int TotalCount)>
        GetPageAsync(
            int page,
            int size,
            int? currentUserId,
            CancellationToken cancellationToken);
}