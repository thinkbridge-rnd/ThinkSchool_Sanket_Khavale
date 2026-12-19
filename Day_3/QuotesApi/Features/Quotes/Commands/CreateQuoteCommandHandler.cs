using MediatR;
using QuotesApi.Abstractions;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace QuotesApi.Features.Quotes.Commands;

public sealed class CreateQuoteCommandHandler(
    IQuoteRepository repository,
    IClock clock,
    ILogger<CreateQuoteCommandHandler> logger)
    : IRequestHandler<CreateQuoteCommand, Result<Quote>>
{
    public async Task<Result<Quote>> Handle(
        CreateQuoteCommand request,
        CancellationToken cancellationToken)
    {
        // 1. Create and validate the domain entity
        var result = Quote.Create(
            request.Author,
            request.Text,
            request.OwnerId,
            clock.UtcNow);

        // 2. Return domain validation error if invalid
        if (!result.IsSuccess)
        {
            logger.LogWarning(
                "Quote creation validation failed for user {UserId}: {Error}",
                request.OwnerId,
                result.Error);

            return result;
        }

        // 3. Save the valid quote
        var quote = await repository.CreateAsync(
            result.Value,
            cancellationToken);

        logger.LogInformation(
            "Created quote {QuoteId} for user {UserId}",
            quote.Id,
            request.OwnerId);

        // 4. Return successful result
        return Result<Quote>.Success(quote);
    }
}
