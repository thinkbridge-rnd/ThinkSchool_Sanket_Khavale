using System.Net;
using System.Net.Http.Headers;
using Azure.Identity;
using Microsoft.Extensions.Configuration;

namespace QuotesBff.Tests;

public sealed class QuotesProxyTests
{
    private const string UserToken = "user.token-part.signature_x";
    private static readonly (string, string[]) UserHeader = ("Authorization", [$"Bearer {UserToken}"]);

    private readonly ProxyHarness _harness = new();

    // --- identity -----------------------------------------------------------------

    [Fact]
    public async Task AnonymousList_UsesManagedIdentityOnTheServiceEndpoint()
    {
        var response = await _harness.SendAsync("GET", "/api/quotes", "?page=2&size=20");

        Assert.Equal(200, response.Status);
        Assert.Equal("""{"items":[]}""", response.Body);
        var sent = Assert.Single(_harness.Api.Requests);
        Assert.Equal("https://api.example/api/service/quotes?page=2&size=20", sent.Url);
        Assert.Equal($"Bearer {FakeCredential.Token}", sent.Headers["Authorization"]);
        Assert.Equal(["api://api-id/.default"], _harness.Credential.Scopes);
    }

    [Fact]
    public async Task SignedInList_ForwardsTheUserTokenToThePublicList()
    {
        await _harness.SendAsync("GET", "/api/quotes", "?page=1&size=20", headers: UserHeader);

        var sent = Assert.Single(_harness.Api.Requests);
        Assert.Equal("https://api.example/api/quotes?page=1&size=20", sent.Url);
        Assert.Equal($"Bearer {UserToken}", sent.Headers["Authorization"]);
        Assert.Equal(0, _harness.Credential.Calls);
    }

    [Theory]
    [InlineData("GET", "/api/quotes/7")]
    [InlineData("PUT", "/api/quotes/7/like")]
    [InlineData("DELETE", "/api/quotes/7/like")]
    [InlineData("GET", "/api/quotes/7/like-status")]
    public async Task QuoteRoutes_ForwardTheUserToken_AndNeverUseManagedIdentity(string method, string path)
    {
        await _harness.SendAsync(method, path, headers: UserHeader);
        await _harness.SendAsync(method, path);

        Assert.Equal(2, _harness.Api.Requests.Count);
        Assert.All(_harness.Api.Requests, sent => Assert.Equal((method, "https://api.example" + path), (sent.Method, sent.Url)));
        Assert.Equal($"Bearer {UserToken}", _harness.Api.Requests[0].Headers["Authorization"]);
        Assert.False(_harness.Api.Requests[1].Headers.ContainsKey("Authorization"));
        Assert.Equal(0, _harness.Credential.Calls);
    }

    [Fact]
    public async Task CreateQuote_ForwardsTokenAndBody()
    {
        const string body = """{"author":"Ünï","text":"“quoted”"}""";
        await _harness.SendAsync("POST", "/api/quotes", body: body, headers: UserHeader);

        var sent = Assert.Single(_harness.Api.Requests);
        Assert.Equal(body, sent.Body);
        Assert.Equal($"Bearer {UserToken}", sent.Headers["Authorization"]);
        Assert.StartsWith("application/json", sent.Headers["Content-Type"]);
    }

    [Theory]
    [InlineData("login")]
    [InlineData("refresh")]
    [InlineData("logout")]
    [InlineData("register")]
    public async Task AuthRoutes_ForwardTheBody_ButNeverABearerToken(string action)
    {
        await _harness.SendAsync("POST", $"/api/auth/{action}", body: """{"a":1}""", headers: UserHeader);

        var sent = Assert.Single(_harness.Api.Requests);
        Assert.Equal($"https://api.example/api/auth/{action}", sent.Url);
        Assert.Equal("""{"a":1}""", sent.Body);
        Assert.False(sent.Headers.ContainsKey("Authorization"));
        Assert.Equal(0, _harness.Credential.Calls);
    }

    [Theory]
    [InlineData("Basic abc")]
    [InlineData("Bearer")]
    [InlineData("Bearer ")]
    [InlineData("")]
    [InlineData("Bearer a b")]
    [InlineData("Bearer a\r\nX-Evil: 1")]
    public async Task MalformedUserToken_Is401_AndNeverBecomesTheServiceIdentity(string value)
    {
        var response = await _harness.SendAsync("GET", "/api/quotes", headers: ("Authorization", [value]));

        Assert.Equal(401, response.Status);
        Assert.Empty(_harness.Api.Requests);
        Assert.Equal(0, _harness.Credential.Calls);
    }

    [Fact]
    public async Task OversizedOrRepeatedUserToken_Is401()
    {
        var oversized = "Bearer " + new string('a', QuotesProxy.MaxAuthorizationLength);
        Assert.Equal(401, (await _harness.SendAsync("GET", "/api/quotes", headers: ("Authorization", [oversized]))).Status);
        Assert.Equal(401, (await _harness.SendAsync("GET", "/api/quotes", headers: ("Authorization", ["Bearer a", "Bearer b"]))).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    // --- allowlist ----------------------------------------------------------------

    [Theory]
    [InlineData("/api/quotes/performance/slow-authors")]
    [InlineData("/api/quotes/performance/optimise-authors")]
    [InlineData("/api/quotes/compare-readers")]
    [InlineData("/api/service/quotes")]
    [InlineData("/api/diagnostics/http-trace")]
    [InlineData("/api/collections")]
    [InlineData("/api/quotes/")]
    [InlineData("/api/quotes/0")]
    [InlineData("/api/quotes/01")]
    [InlineData("/api/quotes/-1")]
    [InlineData("/api/quotes/99999999999")]
    [InlineData("/api/quotes/4294967297")]
    [InlineData("/api/quotes/١")]
    [InlineData("/api/quotes/1\n")]
    [InlineData("/api/quotes/1/like/x")]
    [InlineData("/api/quotes/../service/quotes")]
    [InlineData("/api/quotes/1/../../service/quotes")]
    [InlineData("/api//quotes")]
    [InlineData("/api/Quotes")]
    [InlineData("/api/https://evil.example")]
    [InlineData("//evil.example/api/quotes")]
    [InlineData("/health")]
    [InlineData("/openapi/v1.json")]
    [InlineData("")]
    public async Task UnknownPaths_Are404_AndReachNothing(string path)
    {
        Assert.Equal(404, (await _harness.SendAsync("GET", path, headers: UserHeader)).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Theory]
    [InlineData("DELETE", "/api/quotes/1", "GET")]
    [InlineData("PUT", "/api/quotes/1", "GET")]
    [InlineData("DELETE", "/api/quotes", "GET, POST")]
    [InlineData("GET", "/api/auth/login", "POST")]
    [InlineData("POST", "/api/quotes/1/like", "PUT, DELETE")]
    [InlineData("PATCH", "/api/quotes", "GET, POST")]
    [InlineData("get", "/api/quotes", "GET, POST")]
    public async Task WrongMethods_Are405(string method, string path, string allow)
    {
        var response = await _harness.SendAsync(method, path, headers: UserHeader);

        Assert.Equal(405, response.Status);
        Assert.Equal(allow, response.Headers.Allow);
        Assert.Empty(_harness.Api.Requests);
    }

    // --- query --------------------------------------------------------------------

    [Theory]
    [InlineData("?page=0")]
    [InlineData("?page=-1")]
    [InlineData("?page=abc")]
    [InlineData("?page=")]
    [InlineData("?page=1.5")]
    [InlineData("?page=%201")]
    [InlineData("?page=2147483648")]
    [InlineData("?size=101")]
    [InlineData("?page=1&page=2")]
    [InlineData("?page=1&Page=2")]
    [InlineData("?page=1&extra=x")]
    [InlineData("?page=1%26extra%3Dx")]
    public async Task InvalidListQueries_Are400(string query)
    {
        Assert.Equal(400, (await _harness.SendAsync("GET", "/api/quotes", query)).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task QueryOnOtherRoutes_Is400()
    {
        Assert.Equal(400, (await _harness.SendAsync("GET", "/api/quotes/1", "?page=1")).Status);
        Assert.Equal(400, (await _harness.SendAsync("POST", "/api/auth/login", "?x=1", body: "{}")).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task Query_IsRebuiltFromParsedNumbers()
    {
        await _harness.SendAsync("GET", "/api/quotes", "?size=0020&page=%31");
        Assert.EndsWith("/api/service/quotes?page=1&size=20", _harness.Api.Requests.Single().Url);
    }

    // --- body and headers ---------------------------------------------------------

    [Theory]
    [InlineData(true)]
    [InlineData(false)] // chunked upload: no Content-Length to check
    public async Task OversizedBody_Is413(bool sendContentLength)
    {
        var body = new string('x', QuotesProxy.MaxBodyBytes + 1);
        var response = await _harness.SendAsync("POST", "/api/auth/login", body: body, sendContentLength: sendContentLength);

        Assert.Equal(413, response.Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task BodyAtTheLimit_IsForwardedWhole()
    {
        var body = new string('x', QuotesProxy.MaxBodyBytes);
        await _harness.SendAsync("POST", "/api/auth/login", body: body);
        Assert.Equal(body, _harness.Api.Requests.Single().Body);
    }

    [Theory]
    [InlineData("GET", "/api/quotes")]
    [InlineData("PUT", "/api/quotes/1/like")]
    [InlineData("DELETE", "/api/quotes/1/like")]
    public async Task BodyOnABodylessRoute_Is413(string method, string path)
    {
        Assert.Equal(413, (await _harness.SendAsync(method, path, body: "x")).Status);
        Assert.Equal(413, (await _harness.SendAsync(method, path, body: "x", sendContentLength: false)).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Theory]
    [InlineData("text/plain")]
    [InlineData("application/x-www-form-urlencoded")]
    [InlineData("application/json; charset=utf-16")]
    [InlineData(null)]
    public async Task NonJsonBody_Is415(string? contentType)
    {
        Assert.Equal(415, (await _harness.SendAsync("POST", "/api/auth/login", body: "{}", contentType: contentType)).Status);
        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task RegistrationSecret_GoesOnlyToRegister()
    {
        var secret = ("X-Registration-Secret", new[] { "typed-by-the-user" });
        await _harness.SendAsync("POST", "/api/auth/register", body: "{}", headers: secret);
        await _harness.SendAsync("POST", "/api/auth/login", body: "{}", headers: secret);
        await _harness.SendAsync("GET", "/api/quotes", headers: secret);

        Assert.Equal("typed-by-the-user", _harness.Api.Requests[0].Headers["X-Registration-Secret"]);
        Assert.False(_harness.Api.Requests[1].Headers.ContainsKey("X-Registration-Secret"));
        Assert.False(_harness.Api.Requests[2].Headers.ContainsKey("X-Registration-Secret"));
    }

    [Fact]
    public async Task InvalidRegistrationSecret_Is400()
    {
        string[][] invalid = [["a", "b"], ["a\r\nX-Evil: 1"], [new string('a', QuotesProxy.MaxRegistrationSecretLength + 1)]];
        foreach (var values in invalid)
        {
            Assert.Equal(400, (await _harness.SendAsync("POST", "/api/auth/register", body: "{}",
                headers: ("X-Registration-Secret", values))).Status);
        }

        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task OtherRequestHeaders_AreDropped()
    {
        await _harness.SendAsync("GET", "/api/quotes/1", headers:
        [
            UserHeader, ("Cookie", ["a=b"]), ("Host", ["evil.example"]), ("X-Forwarded-For", ["1.2.3.4"]),
            ("X-Forwarded-Host", ["evil.example"]), ("X-MS-CLIENT-PRINCIPAL", ["x"]), ("X-HTTP-Method-Override", ["DELETE"])
        ]);

        Assert.Equal(["Accept", "Authorization"], _harness.Api.Requests.Single().Headers.Keys.Order());
    }

    // --- answers ------------------------------------------------------------------

    [Theory]
    [InlineData(HttpStatusCode.BadRequest)]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    [InlineData(HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.Conflict)]
    [InlineData(HttpStatusCode.InternalServerError)]
    public async Task ApiErrorsForUsers_PassThroughUnchanged(HttpStatusCode status)
    {
        _harness.Api.Answer = _ => Task.FromResult(FakeApi.Json(status, """{"title":"from the API"}"""));
        var response = await _harness.SendAsync("GET", "/api/quotes", headers: UserHeader);

        Assert.Equal((int)status, response.Status);
        Assert.Equal("""{"title":"from the API"}""", response.Body);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    public async Task RefusedManagedIdentity_Is502_NotALoginPrompt(HttpStatusCode status)
    {
        _harness.Api.Answer = _ => Task.FromResult(FakeApi.Json(status, """{"detail":"internal"}"""));
        var response = await _harness.SendAsync("GET", "/api/quotes");

        Assert.Equal(502, response.Status);
        Assert.DoesNotContain("internal", response.Body);
        Assert.Contains("refused the Managed Identity", _harness.Log.All);
    }

    [Fact]
    public async Task FailedTokenAcquisition_Is503_WithNoFallback()
    {
        _harness.Credential.Failure = new CredentialUnavailableException("identity endpoint detail");
        var response = await _harness.SendAsync("GET", "/api/quotes");

        Assert.Equal(503, response.Status);
        Assert.DoesNotContain("identity endpoint detail", response.Body);
        Assert.Empty(_harness.Api.Requests);
    }

    [Fact]
    public async Task FailedTokenAcquisition_DoesNotAffectSignedInUsers()
    {
        _harness.Credential.Failure = new CredentialUnavailableException("down");
        Assert.Equal(200, (await _harness.SendAsync("GET", "/api/quotes", headers: UserHeader)).Status);
    }

    [Fact]
    public async Task UnreachableApi_Is502_AndTimeout_Is504()
    {
        _harness.Api.Answer = _ => throw new HttpRequestException(HttpRequestError.ConnectionError);
        Assert.Equal(502, (await _harness.SendAsync("GET", "/api/quotes")).Status);

        _harness.Api.Answer = _ => throw new TaskCanceledException("timeout");
        Assert.Equal(504, (await _harness.SendAsync("GET", "/api/quotes")).Status);
    }

    [Fact]
    public async Task Redirects_AreNotPassedOn()
    {
        _harness.Api.Answer = _ =>
        {
            var redirect = new HttpResponseMessage(HttpStatusCode.Redirect);
            redirect.Headers.Location = new Uri("https://evil.example");
            return Task.FromResult(redirect);
        };
        var response = await _harness.SendAsync("GET", "/api/quotes");

        Assert.Equal(502, response.Status);
        Assert.False(response.Headers.ContainsKey("Location"));
    }

    [Fact]
    public async Task ResponseHeaders_AreAllowlistedAndNeverCacheable()
    {
        _harness.Api.Answer = _ =>
        {
            var answer = FakeApi.Json(HttpStatusCode.TooManyRequests, "{}");
            answer.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(30));
            answer.Headers.Add("Set-Cookie", "a=b");
            answer.Headers.Add("Server", "Kestrel");
            return Task.FromResult(answer);
        };
        var response = await _harness.SendAsync("GET", "/api/quotes/1");

        Assert.Equal("30", response.Headers.RetryAfter);
        Assert.Equal("no-store", response.Headers.CacheControl);
        Assert.False(response.Headers.ContainsKey("Set-Cookie"));
        Assert.False(response.Headers.ContainsKey("Server"));
    }

    // --- logs and settings --------------------------------------------------------

    [Fact]
    public async Task Logs_ShowClaims_ButNoTokenSecretOrBody()
    {
        await _harness.SendAsync("GET", "/api/quotes");
        await _harness.SendAsync("GET", "/api/quotes", headers: UserHeader);
        await _harness.SendAsync("POST", "/api/auth/register", body: """{"password":"p4ssw0rd"}""",
            headers: ("X-Registration-Secret", ["reg-secret"]));

        Assert.Contains("Audience=api-id ObjectId=identity-id Roles=[\"Quotes.Read.All\"]", _harness.Log.All);
        Assert.Contains("GET /api/service/quotes as managed-identity: 200", _harness.Log.All);
        foreach (var secret in new[] { FakeCredential.Signature, UserToken, "p4ssw0rd", "reg-secret" })
        {
            Assert.DoesNotContain(secret, _harness.Log.All);
        }
    }

    [Theory]
    [InlineData("https://api.example", true)]
    [InlineData("http://localhost:5029", true)]
    [InlineData("http://api.example", false)]
    [InlineData("https://api.example/path", false)]
    [InlineData("https://user:pw@api.example", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Options_RequireASafeApiAddress(string? url, bool valid)
    {
        var section = Settings(url, "api://id/.default", Guid.NewGuid().ToString());

        if (valid) Assert.Equal(new Uri(url!), BffOptions.From(section).ApiBaseUrl);
        else Assert.Throws<InvalidOperationException>(() => BffOptions.From(section));
    }

    [Theory]
    [InlineData("api://id/access_as_user", "11111111-1111-1111-1111-111111111111")]
    [InlineData(null, "11111111-1111-1111-1111-111111111111")]
    [InlineData("api://id/.default", "not-a-guid")]
    [InlineData("api://id/.default", null)]
    public void Options_RequireScopeAndIdentity(string? scope, string? clientId) =>
        Assert.Throws<InvalidOperationException>(() => BffOptions.From(Settings("https://api.example", scope, clientId)));

    private static IConfiguration Settings(string? url, string? scope, string? clientId) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ApiBaseUrl"] = url, ["ApiScope"] = scope, ["ManagedIdentityClientId"] = clientId
        }).Build();
}
