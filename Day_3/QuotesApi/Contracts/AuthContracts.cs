
using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace QuotesApi.Contracts;

// Represents the request payload for user login.
public sealed record LoginRequest
{
    [Required, EmailAddress, StringLength(256)]
    public required string Email { get; init; }
    [Required]
    public required string Password { get; init; }
}

// Represents the response payload for a successful login.
public sealed record LoginResponse(
    [property: JsonPropertyName("access_token")] string AccessToken,
    [property: JsonPropertyName("refresh_token")] string RefreshToken,
    [property: JsonPropertyName("expires_in")] int ExpiresIn);


// Represents the request payload for refreshing tokens.
public sealed record RefreshRequest
{
    [Required]
    public required string RefreshToken { get; init; }
}

// Represents the response payload for a successful token refresh.
public sealed record RefreshResponse(
    [property: JsonPropertyName("access_token")] string AccessToken,
    [property: JsonPropertyName("refresh_token")] string RefreshToken,
    [property: JsonPropertyName("expires_in")] int ExpiresIn);


// Represents the request payload for user logout.
public sealed record LogoutRequest
{
    [Required]
    public required string RefreshToken { get; init; }
}

// Represents the request payload for user registration.
public sealed record RegisterRequest
{
    [Required, EmailAddress, StringLength(256)]
    public required string Email { get; init; }

    [Required, MinLength(8), StringLength(128)]
    public required string Password { get; init; }
}
