using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Primitives;

namespace QuotesBff;

/// <summary>
/// Strict proxy between the Angular app and the Quotes API. It rebuilds every
/// upstream request from validated parts instead of forwarding what it received.
/// It never logs headers, bodies or query values.
/// </summary>
public sealed class QuotesProxy(
    IHttpClientFactory httpClientFactory,
    ServiceTokenProvider serviceToken,
    BffOptions options,
    ILogger<QuotesProxy> logger)
{
    public const string HttpClientName = "quotes-api";

    /// <summary>Longer than the ~30 s the API needs while its database wakes up.</summary>
    public static readonly TimeSpan UpstreamTimeout = TimeSpan.FromSeconds(60);

    /// <summary>The largest valid body is a 1,000-character quote, so 16 KB is generous.</summary>
    public const int MaxBodyBytes = 16 * 1024;
    public const int MaxAuthorizationLength = 8 * 1024;
    public const int MaxRegistrationSecretLength = 512;

    private const string ServiceListPath = "/api/service/quotes";
    private const string RegistrationSecretHeader = "X-Registration-Secret";
    private const int MaxPageSize = 100;

    public async Task HandleAsync(HttpContext context)
    {
        var cancellationToken = context.RequestAborted;
        try
        {
            await ForwardAsync(context, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // The browser went away; there is nobody to answer.
        }
        catch (ServiceTokenException exception)
        {
            // Fail closed: never fall back to the public list.
            logger.LogError(exception, "Managed Identity token acquisition failed");
            await RejectAsync(context, StatusCodes.Status503ServiceUnavailable, "The quotes service is temporarily unavailable.");
        }
        catch (OperationCanceledException)
        {
            logger.LogWarning("The Quotes API did not answer in time");
            await RejectAsync(context, StatusCodes.Status504GatewayTimeout, "The quotes service took too long to answer.");
        }
        catch (HttpRequestException exception)
        {
            logger.LogError("The Quotes API could not be reached: {Error}", exception.HttpRequestError);
            await RejectAsync(context, StatusCodes.Status502BadGateway, "The quotes service could not be reached.");
        }
    }

    private async Task ForwardAsync(HttpContext context, CancellationToken cancellationToken)
    {
        var request = context.Request;

        var route = ProxyRoutes.Match(request.Method, request.Path.Value ?? "", out var allowedMethods);
        if (route is null)
        {
            if (allowedMethods.Count == 0)
            {
                await RejectAsync(context, StatusCodes.Status404NotFound, "Not found.");
                return;
            }

            context.Response.Headers.Allow = string.Join(", ", allowedMethods);
            await RejectAsync(context, StatusCodes.Status405MethodNotAllowed, "Method not allowed.");
            return;
        }

        if (!TryBuildQuery(route, request.Query, out var query))
        {
            await RejectAsync(context, StatusCodes.Status400BadRequest, "Invalid query parameters.");
            return;
        }

        // Presence decides, not validity: a broken user token must never turn into the service identity.
        var hasUserToken = route.AcceptsUserToken && request.Headers.ContainsKey("Authorization");
        AuthenticationHeaderValue? authorization = null;
        if (hasUserToken && !TryReadBearer(request.Headers.Authorization, out authorization))
        {
            await RejectAsync(context, StatusCodes.Status401Unauthorized, "Invalid authorization header.");
            return;
        }

        string? registrationSecret = null;
        if (route.AcceptsRegistrationSecret &&
            !TryReadRegistrationSecret(request.Headers[RegistrationSecretHeader], out registrationSecret))
        {
            await RejectAsync(context, StatusCodes.Status400BadRequest, "Invalid registration header.");
            return;
        }

        if (route.HasBody && !IsJson(request.ContentType))
        {
            await RejectAsync(context, StatusCodes.Status415UnsupportedMediaType, "Send application/json.");
            return;
        }

        var body = await ReadBodyAsync(request, route.HasBody ? MaxBodyBytes : 0, cancellationToken);
        if (body is null)
        {
            await RejectAsync(context, StatusCodes.Status413PayloadTooLarge, "The request body is too large.");
            return;
        }

        var useServiceIdentity = route.IsQuoteList && !hasUserToken;
        var upstreamPath = useServiceIdentity ? ServiceListPath : route.UpstreamPath;

        using var upstream = new HttpRequestMessage(
            new HttpMethod(route.Method), new Uri(options.ApiBaseUrl, upstreamPath + query));
        upstream.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        upstream.Headers.Authorization = useServiceIdentity
            ? new AuthenticationHeaderValue("Bearer", await serviceToken.GetTokenAsync(cancellationToken))
            : authorization;

        if (registrationSecret is not null)
        {
            upstream.Headers.Add(RegistrationSecretHeader, registrationSecret);
        }

        if (route.HasBody)
        {
            upstream.Content = new ByteArrayContent(body);
            upstream.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json", "utf-8");
        }

        using var client = httpClientFactory.CreateClient(HttpClientName);
        using var response = await client.SendAsync(upstream, cancellationToken);

        logger.LogInformation(
            "Proxied {Method} {Path} as {Caller}: {StatusCode}",
            route.Method, upstreamPath, Caller(useServiceIdentity, hasUserToken), (int)response.StatusCode);

        if (useServiceIdentity &&
            response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            // Our identity was refused. That is a server fault, not a reason to ask the visitor to log in.
            logger.LogError("The Quotes API refused the Managed Identity: {StatusCode}", (int)response.StatusCode);
            await RejectAsync(context, StatusCodes.Status502BadGateway, "The quotes service is misconfigured.");
            return;
        }

        if ((int)response.StatusCode is >= 300 and < 400)
        {
            await RejectAsync(context, StatusCodes.Status502BadGateway, "Unexpected answer from the quotes service.");
            return;
        }

        await CopyResponseAsync(response, context.Response, cancellationToken);
    }

    private static string Caller(bool useServiceIdentity, bool hasUserToken) =>
        useServiceIdentity ? "managed-identity" : hasUserToken ? "user" : "anonymous";

    /// <summary>Only page and size, once each, and only on the list. Values are re-written from parsed numbers.</summary>
    private static bool TryBuildQuery(ProxyRoute route, IQueryCollection query, out string result)
    {
        result = "";
        if (query.Count == 0)
        {
            return true;
        }

        if (!route.IsQuoteList || query.Keys.Any(key => key is not ("page" or "size")))
        {
            return false;
        }

        var parts = new List<string>(2);
        foreach (var (name, max) in new[] { ("page", int.MaxValue), ("size", MaxPageSize) })
        {
            if (!query.TryGetValue(name, out var values))
            {
                continue;
            }

            if (values.Count != 1 ||
                !int.TryParse(values[0], NumberStyles.None, CultureInfo.InvariantCulture, out var number) ||
                number < 1 || number > max)
            {
                return false;
            }

            parts.Add(string.Create(CultureInfo.InvariantCulture, $"{name}={number}"));
        }

        result = "?" + string.Join('&', parts);
        return true;
    }

    private static bool TryReadBearer(StringValues header, out AuthenticationHeaderValue? authorization)
    {
        authorization = null;
        const string prefix = "Bearer ";

        if (header.Count != 1 || header[0] is not { Length: <= MaxAuthorizationLength } value ||
            !value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var token = value[prefix.Length..];
        if (token.Length == 0 || !token.All(IsJwtCharacter))
        {
            return false;
        }

        authorization = new AuthenticationHeaderValue("Bearer", token);
        return true;
    }

    private static bool IsJwtCharacter(char c) => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_';

    /// <summary>A missing header is passed on as missing: the API decides, and answers 401.</summary>
    private static bool TryReadRegistrationSecret(StringValues header, out string? secret)
    {
        secret = null;
        if (header.Count == 0)
        {
            return true;
        }

        if (header.Count != 1 || header[0] is not { Length: <= MaxRegistrationSecretLength } value ||
            value.Any(c => c is < ' ' or > '~'))
        {
            return false;
        }

        secret = value;
        return true;
    }

    private static bool IsJson(string? contentType) =>
        MediaTypeHeaderValue.TryParse(contentType, out var parsed) &&
        string.Equals(parsed.MediaType, "application/json", StringComparison.OrdinalIgnoreCase) &&
        (parsed.CharSet is null || string.Equals(parsed.CharSet.Trim('"'), "utf-8", StringComparison.OrdinalIgnoreCase));

    /// <summary>Counts the bytes that really arrive, so a missing or false Content-Length does not help. Null = too large.</summary>
    private static async Task<byte[]?> ReadBodyAsync(HttpRequest request, int maxBytes, CancellationToken cancellationToken)
    {
        if (request.ContentLength > maxBytes)
        {
            return null;
        }

        var buffer = new byte[maxBytes + 1];
        var length = await request.Body.ReadAtLeastAsync(
            buffer, buffer.Length, throwOnEndOfStream: false, cancellationToken);
        return length > maxBytes ? null : buffer[..length];
    }

    private static async Task CopyResponseAsync(
        HttpResponseMessage source, HttpResponse target, CancellationToken cancellationToken)
    {
        target.StatusCode = (int)source.StatusCode;
        SetSafeHeaders(target);

        // Response headers are an allowlist too: Content-Type and Retry-After.
        if (source.Headers.RetryAfter is { } retryAfter)
        {
            target.Headers.RetryAfter = retryAfter.ToString();
        }

        var body = await source.Content.ReadAsByteArrayAsync(cancellationToken);
        if (body.Length == 0)
        {
            return;
        }

        target.ContentType = source.Content.Headers.ContentType?.ToString();
        target.ContentLength = body.Length;
        await target.Body.WriteAsync(body, cancellationToken);
    }

    private static Task RejectAsync(HttpContext context, int status, string title)
    {
        context.Response.StatusCode = status;
        SetSafeHeaders(context.Response);
        return context.Response.WriteAsJsonAsync(
            new { title, status }, options: null, contentType: "application/problem+json", context.RequestAborted);
    }

    private static void SetSafeHeaders(HttpResponse response)
    {
        // Answers differ per user and carry tokens, so nothing may cache them.
        response.Headers.CacheControl = "no-store";
        response.Headers.XContentTypeOptions = "nosniff";
    }
}
