using Microsoft.Extensions.Configuration;

namespace QuotesBff;

/// <summary>Settings from the "Quotes" section (for example Quotes__ApiBaseUrl). No secrets.</summary>
public sealed record BffOptions(Uri ApiBaseUrl, string ApiScope, string ManagedIdentityClientId)
{
    public const string SectionName = "Quotes";

    public static BffOptions From(IConfiguration section)
    {
        if (!Uri.TryCreate(section["ApiBaseUrl"], UriKind.Absolute, out var baseUrl) ||
            baseUrl.PathAndQuery != "/" ||
            baseUrl.UserInfo.Length > 0 ||
            !IsSafeTransport(baseUrl))
        {
            throw new InvalidOperationException(
                "Quotes:ApiBaseUrl must be an https origin without a path, for example https://api.example.com.");
        }

        var scope = section["ApiScope"];
        if (scope is null || !scope.StartsWith("api://", StringComparison.Ordinal) ||
            !scope.EndsWith("/.default", StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "Quotes:ApiScope must look like api://<api-client-id>/.default.");
        }

        var clientId = section["ManagedIdentityClientId"];
        if (!Guid.TryParse(clientId, out _))
        {
            throw new InvalidOperationException(
                "Quotes:ManagedIdentityClientId must be the client ID (a GUID) of the user-assigned identity.");
        }

        return new BffOptions(baseUrl, scope, clientId);
    }

    /// <summary>Tokens and passwords pass through, so plain http is allowed only to this computer.</summary>
    private static bool IsSafeTransport(Uri url) =>
        url.Scheme == Uri.UriSchemeHttps || (url.Scheme == Uri.UriSchemeHttp && url.IsLoopback);
}
