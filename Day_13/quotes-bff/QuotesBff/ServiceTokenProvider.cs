using System.Text.Json;
using Azure.Core;
using Microsoft.Extensions.Logging;

namespace QuotesBff;

/// <summary>Thrown when Managed Identity cannot provide a token. Carries no token or response body.</summary>
public sealed class ServiceTokenException(Exception inner)
    : Exception("The Managed Identity token could not be acquired.", inner);

/// <summary>Gets the app-only token for the Quotes API from Managed Identity.</summary>
public sealed class ServiceTokenProvider(
    TokenCredential credential, BffOptions options, ILogger<ServiceTokenProvider> logger)
{
    private long _lastLoggedExpiry;

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        AccessToken token;
        try
        {
            // Azure.Identity caches the token and renews it before it expires.
            token = await credential.GetTokenAsync(
                new TokenRequestContext([options.ApiScope]), cancellationToken);
        }
        catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
        {
            throw new ServiceTokenException(exception);
        }

        var expiry = token.ExpiresOn.UtcTicks;
        if (Interlocked.Exchange(ref _lastLoggedExpiry, expiry) != expiry)
        {
            LogNewToken(token);
        }

        return token.Token;
    }

    /// <summary>Evidence for operators: selected claims only, never the token itself.</summary>
    private void LogNewToken(AccessToken token)
    {
        try
        {
            var payload = token.Token.Split('.')[1].Replace('-', '+').Replace('_', '/');
            payload = payload.PadRight(payload.Length + (4 - payload.Length % 4) % 4, '=');
            using var claims = JsonDocument.Parse(Convert.FromBase64String(payload));

            logger.LogInformation(
                "Managed Identity token acquired. Audience={Audience} ObjectId={ObjectId} Roles={Roles} ExpiresOn={ExpiresOn:O}",
                Read(claims, "aud"), Read(claims, "oid"), Read(claims, "roles"), token.ExpiresOn);
        }
        catch (Exception exception) when (exception is FormatException or JsonException or IndexOutOfRangeException)
        {
            logger.LogInformation(
                "Managed Identity token acquired (claims not readable). ExpiresOn={ExpiresOn:O}", token.ExpiresOn);
        }
    }

    private static string Read(JsonDocument claims, string name) =>
        claims.RootElement.TryGetProperty(name, out var value) ? value.ToString() : "(none)";
}
