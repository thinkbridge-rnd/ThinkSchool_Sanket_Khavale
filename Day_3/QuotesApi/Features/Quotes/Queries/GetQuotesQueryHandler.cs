
using MediatR;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace QuotesApi.Features.Quotes.Queries;

public sealed class GetQuotesQueryHandler(
    IQuoteRepository repository)
    : IRequestHandler<
        GetQuotesQuery,
        (IReadOnlyList<QuoteReadModel> Items, int TotalCount)>
{
    public async Task<
        (IReadOnlyList<QuoteReadModel> Items, int TotalCount)> Handle(
        GetQuotesQuery request,
        CancellationToken cancellationToken)
    {
        return await repository.GetPageAsync(
            request.Page,
            request.Size,
            request.CurrentUserId,
            cancellationToken);
    }
}
