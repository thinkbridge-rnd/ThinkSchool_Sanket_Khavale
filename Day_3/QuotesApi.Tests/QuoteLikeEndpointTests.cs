using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using QuotesApi.Data;
using QuotesApi.Models;

namespace QuotesApi.Tests;

[Collection(SqlServerTestCollection.Name)]
public class QuoteLikeEndpointTests{
    private static readonly DateTimeOffset Timestamp =
        new(2026, 12, 14, 11, 0, 0, TimeSpan.Zero);

    private readonly CustomWebApplicationFactory _factory;

    public QuoteLikeEndpointTests(SqlServerTestFixture fixture)
    {
        _factory = new CustomWebApplicationFactory(fixture);
    }

    [Fact]
    public async Task LikeQuote_AuthenticatedUserCanLikeAndRepeatWithoutDuplicate()
    {
        using var client = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(client);

        Assert.Equal(HttpStatusCode.OK, (await client.PutAsync(
            $"/api/quotes/{quoteId}/like", content: null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsync(
            $"/api/quotes/{quoteId}/like", content: null)).StatusCode);
        Assert.Equal(1, await GetLikeCountAsync(quoteId));
    }

    [Fact]
    public async Task LikeQuote_NonexistentQuoteReturnsNotFound()
    {
        using var client = CreateAuthenticatedClient();

        var response = await client.PutAsync("/api/quotes/987654/like", content: null);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task LikeQuote_UnauthenticatedRequestReturnsUnauthorized()
    {
        using var client = _factory.CreateClient();

        var response = await client.PutAsync("/api/quotes/1/like", content: null);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task UnlikeQuote_AuthenticatedUserCanUnlikeAndRepeatWithoutLikeRows()
    {
        using var client = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(client);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsync(
            $"/api/quotes/{quoteId}/like", content: null)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync(
            $"/api/quotes/{quoteId}/like")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.DeleteAsync(
            $"/api/quotes/{quoteId}/like")).StatusCode);
        Assert.Equal(0, await GetLikeCountAsync(quoteId));
    }

    [Fact]
    public async Task UnlikeQuote_NonexistentQuoteReturnsNotFound()
    {
        using var client = CreateAuthenticatedClient();

        var response = await client.DeleteAsync("/api/quotes/987654/like");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task UnlikeQuote_UnauthenticatedRequestReturnsUnauthorized()
    {
        using var client = _factory.CreateClient();

        var response = await client.DeleteAsync("/api/quotes/1/like");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetLikeStatus_ReturnsCountAndCurrentUserStatus()
    {
        using var firstUserClient = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(firstUserClient);
        Assert.Equal(HttpStatusCode.OK, (await firstUserClient.PutAsync(
            $"/api/quotes/{quoteId}/like", content: null)).StatusCode);

        var statusForLiker = await GetStatusAsync(firstUserClient, quoteId);
        Assert.Equal(1, statusForLiker.GetProperty("likeCount").GetInt32());
        Assert.True(statusForLiker.GetProperty("isLikedByCurrentUser").GetBoolean());

        var secondUserId = await CreateUserAsync();
        using var secondUserClient = CreateAuthenticatedClient(secondUserId);
        var statusForOtherUser = await GetStatusAsync(secondUserClient, quoteId);
        Assert.Equal(1, statusForOtherUser.GetProperty("likeCount").GetInt32());
        Assert.False(statusForOtherUser.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    [Fact]
    public async Task GetLikeStatus_WhenCurrentUserHasNotLiked_ReturnsFalseAndCorrectCount()
    {
        using var firstUserClient = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(firstUserClient);
        var secondUserId = await CreateUserAsync();
        using var secondUserClient = CreateAuthenticatedClient(secondUserId);
        Assert.Equal(HttpStatusCode.OK, (await firstUserClient.PutAsync(
            $"/api/quotes/{quoteId}/like", content: null)).StatusCode);

        var status = await GetStatusAsync(secondUserClient, quoteId);

        Assert.Equal(1, status.GetProperty("likeCount").GetInt32());
        Assert.False(status.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    [Fact]
    public async Task GetLikeStatus_NonexistentQuoteReturnsNotFound()
    {
        using var client = CreateAuthenticatedClient();

        var response = await client.GetAsync("/api/quotes/987654/like-status");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task GetLikeStatus_UnauthenticatedRequestReturnsUnauthorized()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/api/quotes/1/like-status");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private HttpClient CreateAuthenticatedClient(int userId = 1)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(
            "Bearer",
            AuthTestHelpers.CreateTestToken(userId));
        return client;
    }

    private static async Task<int> CreateQuoteAsync(HttpClient client)
    {
        var response = await client.PostAsJsonAsync(
            "/api/quotes",
            new
            {
                author = "Maya Angelou",
                text = "Nothing will work unless you do."
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.GetProperty("id").GetInt32();
    }

    private async Task<int> CreateUserAsync()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var user = new User(
            $"{Guid.NewGuid():N}@example.com",
            "test-hash",
            Timestamp);
        dbContext.Users.Add(user);
        await dbContext.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> GetLikeCountAsync(int quoteId)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await dbContext.QuoteLikes.CountAsync(like => like.QuoteId == quoteId);
    }

    private static async Task<JsonElement> GetStatusAsync(HttpClient client, int quoteId)
    {
        var response = await client.GetAsync($"/api/quotes/{quoteId}/like-status");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.Clone();
    }
}
