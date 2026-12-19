using MediatR;
using QuotesApi.Models;

namespace QuotesApi.Features.Quotes.Commands;

public sealed record CreateQuoteCommand(
    string Author,
    string Text,
    int OwnerId
) : IRequest<Result<Quote>>;