using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;

namespace QuotesBff;

/// <summary>
/// One allowed API operation. <see cref="UpstreamPath"/> is always built from a
/// constant and a parsed number, never copied from the caller's URL.
/// </summary>
public sealed record ProxyRoute(
    string Method,
    string UpstreamPath,
    bool HasBody = false,
    bool AcceptsUserToken = false,
    bool AcceptsRegistrationSecret = false,
    bool IsQuoteList = false);

/// <summary>The complete list of what the browser may reach. Anything else is refused.</summary>
public static partial class ProxyRoutes
{
    /// <summary>
    /// Returns the matching route, or null. <paramref name="allowedMethods"/> is empty
    /// for an unknown path and filled when only the method is wrong.
    /// </summary>
    public static ProxyRoute? Match(string method, string path, out IReadOnlyList<string> allowedMethods)
    {
        var routes = RoutesFor(path);
        allowedMethods = routes.Select(route => route.Method).ToArray();
        return routes.FirstOrDefault(route => route.Method == method);
    }

    private static ProxyRoute[] RoutesFor(string path)
    {
        switch (path)
        {
            // Auth endpoints never receive a bearer token (same rule as the Angular authInterceptor).
            case "/api/auth/register":
                return [new(HttpMethods.Post, path, HasBody: true, AcceptsRegistrationSecret: true)];
            case "/api/auth/login":
            case "/api/auth/refresh":
            case "/api/auth/logout":
                return [new(HttpMethods.Post, path, HasBody: true)];
            case "/api/quotes":
                return
                [
                    new(HttpMethods.Get, path, AcceptsUserToken: true, IsQuoteList: true),
                    new(HttpMethods.Post, path, HasBody: true, AcceptsUserToken: true)
                ];
        }

        var match = QuotePath().Match(path);
        if (!match.Success || !int.TryParse(
                match.Groups["id"].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var id))
        {
            return [];
        }

        var quote = string.Create(CultureInfo.InvariantCulture, $"/api/quotes/{id}");
        return match.Groups["action"].Value switch
        {
            "" => [new(HttpMethods.Get, quote, AcceptsUserToken: true)],
            "/like" =>
            [
                new(HttpMethods.Put, quote + "/like", AcceptsUserToken: true),
                new(HttpMethods.Delete, quote + "/like", AcceptsUserToken: true)
            ],
            "/like-status" => [new(HttpMethods.Get, quote + "/like-status", AcceptsUserToken: true)],
            _ => []
        };
    }

    // \z, not $: $ would also accept a trailing line break.
    [GeneratedRegex(@"\A/api/quotes/(?<id>[1-9][0-9]{0,9})(?<action>/like|/like-status)?\z", RegexOptions.CultureInvariant)]
    private static partial Regex QuotePath();
}
