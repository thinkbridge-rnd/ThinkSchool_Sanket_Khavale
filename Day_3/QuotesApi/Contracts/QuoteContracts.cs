using System.ComponentModel.DataAnnotations;

namespace QuotesApi.Contracts;


public sealed record CreateQuoteRequest
{

    [Required, StringLength(200, MinimumLength = 1)]
    public required string Author { get; init; }


    [Required, StringLength(1000, MinimumLength = 1)]
    public required string Text { get; init; }
}


public sealed record UpdateQuoteRequest
{

    [Required, StringLength(200, MinimumLength = 1)]
    public required string Author { get; init; }
}


public sealed record QuoteResponse(int Id, string Author, string Text);


public sealed record QuotePageResponse(
    IReadOnlyList<QuoteResponse> Items,
    int Page,
    int Size,
    int TotalCount);
