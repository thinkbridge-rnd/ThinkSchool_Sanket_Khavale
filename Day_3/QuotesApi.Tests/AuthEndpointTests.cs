using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using QuotesApi.Data;

namespace QuotesApi.Tests;

[Collection(SqlServerTestCollection.Name)]
public class AuthEndpointTests{
    private static readonly object ValidQuote = new
    {
        author = "Seneca",
        text = "Luck is what happens when preparation meets opportunity."
    };

    private readonly CustomWebApplicationFactory _factory;
    private readonly HttpClient _anonymousClient;

    public AuthEndpointTests(SqlServerTestFixture fixture)
    {
        _factory = new CustomWebApplicationFactory(fixture);
        _anonymousClient = _factory.CreateClient();
    }

    private async Task<int> CreateQuoteAsAuthenticatedUserAsync()
    {
        var client = await _factory.CreateAuthenticatedClientAsync();
        var response = await client.PostAsJsonAsync("/api/quotes", ValidQuote);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.GetProperty("id").GetInt32();
    }

    private static void AssertBearerChallenge(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var challenge = Assert.Single(response.Headers.WwwAuthenticate);
        Assert.Equal("Bearer", challenge.Scheme);
    }

    // Login

    [Fact]
    public async Task Login_WithValidCredentials_ReturnsTokens()
    {
        var response = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/login",
            new { email = AuthTestHelpers.TestEmail, password = AuthTestHelpers.TestPassword });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = body.RootElement;

        Assert.Equal(3, root.GetProperty("access_token").GetString()!.Split('.').Length);
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("refresh_token").GetString()));
        Assert.Equal(900, root.GetProperty("expires_in").GetInt32());
    }

    [Fact]
    public async Task Login_WithWrongPassword_Returns401()
    {
        var response = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/login",
            new { email = AuthTestHelpers.TestEmail, password = "wrong-password" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Login_WithUnknownEmail_Returns401()
    {
        var response = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/login",
            new { email = "nobody@example.com", password = AuthTestHelpers.TestPassword });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }


    [Fact]
    public async Task Refresh_ReusingOldToken_RevokesEntireTokenFamily()
    {
        // Login and receive the first refresh token.
        var login = await _factory.LoginWithTokensAsync(_factory.CreateClient());

        // First refresh: should succeed and return a replacement token.
        var firstRefresh = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/refresh",
            new { refreshToken = login.RefreshToken });

        Assert.Equal(HttpStatusCode.OK, firstRefresh.StatusCode);

        using var firstBody = JsonDocument.Parse(
            await firstRefresh.Content.ReadAsStringAsync());

        var newRefreshToken = firstBody.RootElement
            .GetProperty("refresh_token").GetString()!;

        Assert.False(string.IsNullOrWhiteSpace(newRefreshToken));
        Assert.NotEqual(login.RefreshToken, newRefreshToken);

        // Reuse the original token: should trigger family revocation.
        var reuseResponse = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/refresh",
            new { refreshToken = login.RefreshToken });

        Assert.Equal(HttpStatusCode.Unauthorized, reuseResponse.StatusCode);

        // The replacement token must also be revoked.
        var familyCheck = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/refresh",
            new { refreshToken = newRefreshToken });

        Assert.Equal(HttpStatusCode.Unauthorized, familyCheck.StatusCode);
    }

    [Fact]
    public async Task Refresh_ConcurrentRequests_OnlyOneConsumesToken()
    {
        var login = await _factory.LoginWithTokensAsync(_factory.CreateClient());

        var responses = await Task.WhenAll(
            _anonymousClient.PostAsJsonAsync(
                "/api/auth/refresh",
                new { refreshToken = login.RefreshToken }),
            _anonymousClient.PostAsJsonAsync(
                "/api/auth/refresh",
                new { refreshToken = login.RefreshToken }));

        try
        {
            var successfulResponse = Assert.Single(
                responses,
                response => response.StatusCode == HttpStatusCode.OK);
            Assert.Single(
                responses,
                response => response.StatusCode == HttpStatusCode.Unauthorized);

            using var body = JsonDocument.Parse(
                await successfulResponse.Content.ReadAsStringAsync());
            var replacementToken = body.RootElement
                .GetProperty("refresh_token").GetString()!;

            // The losing concurrent request detects reuse and invalidates the family.
            var familyCheck = await _anonymousClient.PostAsJsonAsync(
                "/api/auth/refresh",
                new { refreshToken = replacementToken });

            Assert.Equal(HttpStatusCode.Unauthorized, familyCheck.StatusCode);
        }
        finally
        {
            foreach (var response in responses)
            {
                response.Dispose();
            }
        }
    }


    [Fact]
    public async Task SeededUser_PasswordIsStoredAsBCryptHash()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = await dbContext.Users.SingleAsync(item => item.Email == AuthTestHelpers.TestEmail);

        Assert.NotEqual(AuthTestHelpers.TestPassword, user.PasswordHash);
        Assert.True(BCrypt.Net.BCrypt.Verify(AuthTestHelpers.TestPassword, user.PasswordHash));
    }

    // GET stays public

    [Fact]
    public async Task GetQuotes_WithoutToken_Returns200()
    {
        var id = await CreateQuoteAsAuthenticatedUserAsync();

        Assert.Equal(HttpStatusCode.OK, (await _anonymousClient.GetAsync("/api/quotes")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _anonymousClient.GetAsync($"/api/quotes/{id}")).StatusCode);
    }

    // Missing token

    [Fact]
    public async Task CreateQuote_WithoutToken_Returns401WithBearerChallenge()
    {
        var response = await _anonymousClient.PostAsJsonAsync("/api/quotes", ValidQuote);

        AssertBearerChallenge(response);
        // No token sent, so the challenge carries no error.
        Assert.Null(response.Headers.WwwAuthenticate.Single().Parameter);
    }

    [Fact]
    public async Task DeleteQuote_WithoutToken_Returns401WithBearerChallenge()
    {
        var id = await CreateQuoteAsAuthenticatedUserAsync();

        var response = await _anonymousClient.DeleteAsync($"/api/quotes/{id}");

        AssertBearerChallenge(response);
        // The quote must still exist.
        Assert.Equal(HttpStatusCode.OK, (await _anonymousClient.GetAsync($"/api/quotes/{id}")).StatusCode);
    }

    [Fact]
    public async Task UpdateQuote_WithoutToken_Returns401WithBearerChallenge()
    {
        var id = await CreateQuoteAsAuthenticatedUserAsync();

        var response = await _anonymousClient.PutAsJsonAsync(
            $"/api/quotes/{id}", new { author = "Unauthorized Update" });

        AssertBearerChallenge(response);
        var quote = await _anonymousClient.GetFromJsonAsync<JsonElement>($"/api/quotes/{id}");
        Assert.Equal("Seneca", quote.GetProperty("author").GetString());
    }

    // Valid token

    [Fact]
    public async Task CreateQuote_WithValidToken_Returns201()
    {
        var client = await _factory.CreateAuthenticatedClientAsync();

        var response = await client.PostAsJsonAsync("/api/quotes", ValidQuote);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.NotNull(response.Headers.Location);
    }

    [Fact]
    public async Task DeleteQuote_WithValidToken_Returns204()
    {
        var id = await CreateQuoteAsAuthenticatedUserAsync();
        var client = await _factory.CreateAuthenticatedClientAsync();

        var response = await client.DeleteAsync($"/api/quotes/{id}");

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    // Expired token

    [Fact]
    public async Task CreateQuote_WithExpiredToken_Returns401WithInvalidTokenChallenge()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", AuthTestHelpers.CreateExpiredToken());

        var response = await client.PostAsJsonAsync("/api/quotes", ValidQuote);

        AssertBearerChallenge(response);
        var parameter = response.Headers.WwwAuthenticate.Single().Parameter;
        Assert.NotNull(parameter);
        Assert.Contains("error=\"invalid_token\"", parameter);
        Assert.Contains("expired", parameter);
    }

    [Fact]
    public async Task DeleteQuote_WithExpiredToken_Returns401()
    {
        var id = await CreateQuoteAsAuthenticatedUserAsync();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", AuthTestHelpers.CreateExpiredToken());

        var response = await client.DeleteAsync($"/api/quotes/{id}");

        AssertBearerChallenge(response);
        Assert.Contains("error=\"invalid_token\"", response.Headers.WwwAuthenticate.Single().Parameter);
    }


    [Fact]
    public async Task Logout_RevokesRefreshToken()
    {
        var login = await _factory.LoginWithTokensAsync(_anonymousClient);

        var logoutResponse = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/logout",
            new { refreshToken = login.RefreshToken });

        Assert.Equal(HttpStatusCode.OK, logoutResponse.StatusCode);

        var refreshResponse = await _anonymousClient.PostAsJsonAsync(
            "/api/auth/refresh",
            new { refreshToken = login.RefreshToken });

        Assert.Equal(HttpStatusCode.Unauthorized, refreshResponse.StatusCode);
    }

}
