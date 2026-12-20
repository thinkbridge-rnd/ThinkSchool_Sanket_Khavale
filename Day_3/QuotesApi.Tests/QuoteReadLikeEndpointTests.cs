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
public class QuoteReadLikeEndpointTests{
    private static readonly DateTimeOffset Timestamp =
        new(2026, 12, 14, 11, 0, 0, TimeSpan.Zero);

    private readonly CustomWebApplicationFactory _factory;

    public QuoteReadLikeEndpointTests(SqlServerTestFixture fixture)
    {
        _factory = new CustomWebApplicationFactory(fixture);
    }

    [Fact]
    public async Task GetQuoteById_WithNoLikes_ReturnsZeroAndCurrentUserNotLiked()
    {
        using var client = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(client);

        var quote = await GetQuoteAsync(client, quoteId);

        Assert.Equal(quoteId, quote.GetProperty("id").GetInt32());
        Assert.Equal("Maya Angelou", quote.GetProperty("author").GetString());
        Assert.Equal(0, quote.GetProperty("likeCount").GetInt32());
        Assert.False(quote.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    [Fact]
    public async Task GetQuoteById_WithMultipleLikes_ReturnsCountAndUserSpecificStatus()
    {
        using var likerClient = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(likerClient);
        var secondLikerId = await CreateUserAsync();
        var nonLikerId = await CreateUserAsync();
        await AddLikesAsync((quoteId, 1), (quoteId, secondLikerId));

        var likedQuote = await GetQuoteAsync(likerClient, quoteId);
        using var nonLikerClient = CreateAuthenticatedClient(nonLikerId);
        var quoteForNonLiker = await GetQuoteAsync(nonLikerClient, quoteId);

        Assert.Equal(2, likedQuote.GetProperty("likeCount").GetInt32());
        Assert.True(likedQuote.GetProperty("isLikedByCurrentUser").GetBoolean());
        Assert.Equal(2, quoteForNonLiker.GetProperty("likeCount").GetInt32());
        Assert.False(quoteForNonLiker.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    [Fact]
    public async Task GetQuotes_ReturnsLikeInformationForEachQuote()
    {
        using var client = CreateAuthenticatedClient();
        var likedQuoteId = await CreateQuoteAsync(client, "Liked quote");
        var otherQuoteId = await CreateQuoteAsync(client, "Other quote");
        var emptyQuoteId = await CreateQuoteAsync(client, "Empty quote");
        var secondUserId = await CreateUserAsync();
        await AddLikesAsync(
            (likedQuoteId, 1),
            (likedQuoteId, secondUserId),
            (otherQuoteId, secondUserId));

        var page = await GetQuotesAsync(client);
        var likedQuote = FindQuote(page, likedQuoteId);
        var otherQuote = FindQuote(page, otherQuoteId);
        var emptyQuote = FindQuote(page, emptyQuoteId);

        Assert.Equal(2, likedQuote.GetProperty("likeCount").GetInt32());
        Assert.True(likedQuote.GetProperty("isLikedByCurrentUser").GetBoolean());
        Assert.Equal(1, otherQuote.GetProperty("likeCount").GetInt32());
        Assert.False(otherQuote.GetProperty("isLikedByCurrentUser").GetBoolean());
        Assert.Equal(0, emptyQuote.GetProperty("likeCount").GetInt32());
        Assert.False(emptyQuote.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    [Fact]
    public async Task AnonymousQuoteReads_ReturnCountsAndFalseCurrentUserStatus()
    {
        using var authenticatedClient = CreateAuthenticatedClient();
        var quoteId = await CreateQuoteAsync(authenticatedClient);
        await AddLikesAsync((quoteId, 1));
        using var anonymousClient = _factory.CreateClient();

        var quote = await GetQuoteAsync(anonymousClient, quoteId);
        var page = await GetQuotesAsync(anonymousClient);
        var quoteFromPage = FindQuote(page, quoteId);

        Assert.Equal(1, quote.GetProperty("likeCount").GetInt32());
        Assert.False(quote.GetProperty("isLikedByCurrentUser").GetBoolean());
        Assert.Equal(1, quoteFromPage.GetProperty("likeCount").GetInt32());
        Assert.False(quoteFromPage.GetProperty("isLikedByCurrentUser").GetBoolean());
    }

    private HttpClient CreateAuthenticatedClient(int userId = 1)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(
            "Bearer",
            AuthTestHelpers.CreateTestToken(userId));
        return client;
    }

    private static async Task<int> CreateQuoteAsync(
        HttpClient client,
        string author = "Maya Angelou")
    {
        var response = await client.PostAsJsonAsync(
            "/api/quotes",
            new { author, text = "Nothing will work unless you do." });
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

    private async Task AddLikesAsync(params (int QuoteId, int UserId)[] likes)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        dbContext.QuoteLikes.AddRange(likes.Select(like =>
            new QuoteLike(like.QuoteId, like.UserId, Timestamp)));
        await dbContext.SaveChangesAsync();
    }

    private static async Task<JsonElement> GetQuoteAsync(HttpClient client, int quoteId)
    {
        var response = await client.GetAsync($"/api/quotes/{quoteId}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.Clone();
    }

    private static async Task<JsonElement> GetQuotesAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/quotes?page=1&size=100");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.GetProperty("items").Clone();
    }

    private static JsonElement FindQuote(JsonElement quotes, int quoteId) =>
        quotes.EnumerateArray()
            .Single(quote => quote.GetProperty("id").GetInt32() == quoteId);
}
