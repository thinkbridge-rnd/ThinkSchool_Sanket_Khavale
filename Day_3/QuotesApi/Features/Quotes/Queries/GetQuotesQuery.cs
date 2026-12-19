using MediatR;
using QuotesApi.Models;

namespace QuotesApi.Features.Quotes.Queries;

public sealed record GetQuotesQuery(
    int Page,
    int Size,
    int? CurrentUserId
) : IRequest<(IReadOnlyList<QuoteReadModel> Items, int TotalCount)>;