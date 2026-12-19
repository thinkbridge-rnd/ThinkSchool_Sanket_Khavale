using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
namespace QuotesApi.Contracts;

public sealed record CreateTagRequest
{

    [Required, StringLength(50, MinimumLength = 1)]
    public required string Name { get; init; }
}

public sealed record UpdateTagRequest
{

    [Required, StringLength(50, MinimumLength = 1)]
    public required string Name { get; init; }
}

public sealed record TagResponse(
    int Id,
    string Name);
