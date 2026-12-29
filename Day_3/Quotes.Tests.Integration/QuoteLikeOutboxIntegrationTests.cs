using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using QuotesApi.Data;
using QuotesApi.Models;
using QuotesApi.Repositories;

namespace Quotes.Tests.Integration;

[Collection("SQL Server integration tests")]
public sealed class QuoteLikeOutboxIntegrationTests
{
    private const int UserId = 1;

    private readonly SqlServerFixture _fixture;

    public QuoteLikeOutboxIntegrationTests(SqlServerFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public async Task Startup_AppliesMessagingMigrationToTemporaryDatabase()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

        dbContext.Database.GetDbConnection().Database
            .Should().StartWith("QuotesIntegration_");
        (await dbContext.Database.GetAppliedMigrationsAsync())
            .Should().Contain(migration => migration.EndsWith("_AddServiceBusMessaging"));
        (await dbContext.OutboxMessages.CountAsync()).Should().Be(0);
        (await dbContext.ProcessedMessages.CountAsync()).Should().Be(0);
        (await dbContext.QuoteAnalytics.CountAsync()).Should().Be(0);
        (await dbContext.CollectionActivities.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task LikeQuote_SavesOneLikeAndOneMatchingEvent_AndRepeatAddsNothing()
    {
        using var app = IntegrationTestApplication.Start(_fixture, seedUser: true);
        var quoteId = await CreateQuoteAsync(app);

        var first = await app.Client.PutAsync($"/api/quotes/{quoteId}/like", content: null);
        var second = await app.Client.PutAsync($"/api/quotes/{quoteId}/like", content: null);

        (await ReadMessageAsync(first)).Should().Be("Quote liked successfully.");
        (await ReadMessageAsync(second)).Should().Be("Quote already liked.");

        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var like = await dbContext.QuoteLikes.SingleAsync();
        var message = await dbContext.OutboxMessages.SingleAsync();
        message.PublishedAtUtc.Should().BeNull();

        using var payload = JsonDocument.Parse(message.Payload);
        payload.RootElement.GetProperty("messageId").GetGuid().Should().Be(message.MessageId);
        payload.RootElement.GetProperty("quoteId").GetInt32().Should().Be(quoteId);
        payload.RootElement.GetProperty("userId").GetInt32().Should().Be(UserId);
        payload.RootElement.GetProperty("likedAt").GetDateTimeOffset().Should().Be(like.LikedAt);
    }

    [Fact]
    public async Task ConcurrentIdenticalInserts_SaveOneLikeAndOneEvent()
    {
        const int writers = 8;
        using var app = IntegrationTestApplication.Start(_fixture, seedUser: true);
        var quoteId = await CreateQuoteAsync(app);
        using var start = new Barrier(writers);

        // Calls the repository directly so every writer reaches the insert,
        // instead of some being stopped earlier by the "already liked" check.
        var results = await Task.WhenAll(Enumerable.Range(0, writers).Select(_ =>
            Task.Factory.StartNew(async () =>
            {
                await using var scope = app.Services.CreateAsyncScope();
                var repository = scope.ServiceProvider
                    .GetRequiredService<IQuoteLikeRepository>();
                start.SignalAndWait(TimeSpan.FromSeconds(30));

                try
                {
                    await repository.AddLikeAsync(
                        new QuoteLike(quoteId, UserId, app.Clock.UtcNow),
                        CancellationToken.None);
                    return true;
                }
                catch (DbUpdateException)
                {
                    return false;
                }
            }, TaskCreationOptions.LongRunning).Unwrap()));

        results.Count(saved => saved).Should().Be(1);
        await AssertCountsAsync(app, likes: 1, events: 1);
    }

    [Fact]
    public async Task ConcurrentIdenticalRequests_AllSucceedAndSaveOneEvent()
    {
        using var app = IntegrationTestApplication.Start(_fixture, seedUser: true);
        var quoteId = await CreateQuoteAsync(app);

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ =>
            app.Client.PutAsync($"/api/quotes/{quoteId}/like", content: null)));

        var messages = await Task.WhenAll(responses.Select(ReadMessageAsync));
        messages.Count(message => message == "Quote liked successfully.").Should().Be(1);
        messages.Count(message => message == "Quote already liked.").Should().Be(7);
        await AssertCountsAsync(app, likes: 1, events: 1);
    }

    [Fact]
    public async Task LikeQuote_WhenEventInsertFails_DoesNotSaveLike()
    {
        using var app = IntegrationTestApplication.Start(_fixture, seedUser: true);
        var quoteId = await CreateQuoteAsync(app);

        // A failing constraint, not a trigger, so SQL Server itself does not roll
        // back the transaction: the test proves that EF Core does.
        await ExecuteSqlAsync(app,
            "ALTER TABLE OutboxMessages ADD CONSTRAINT CK_Test_RejectOutbox CHECK (1 = 0)");

        var response = await app.Client.PutAsync($"/api/quotes/{quoteId}/like", content: null);

        response.StatusCode.Should().Be(HttpStatusCode.InternalServerError);
        await AssertCountsAsync(app, likes: 0, events: 0);

        await ExecuteSqlAsync(app,
            "ALTER TABLE OutboxMessages DROP CONSTRAINT CK_Test_RejectOutbox");
        var retry = await app.Client.PutAsync($"/api/quotes/{quoteId}/like", content: null);

        (await ReadMessageAsync(retry)).Should().Be("Quote liked successfully.");
        await AssertCountsAsync(app, likes: 1, events: 1);
    }

    private static async Task<int> CreateQuoteAsync(IntegrationTestApplication app)
    {
        app.AuthenticateAs(UserId);
        var response = await app.Client.PostAsJsonAsync(
            "/api/quotes",
            new { author = "Maya Angelou", text = "Keep going." });
        response.StatusCode.Should().Be(HttpStatusCode.Created);
        var quote = await response.Content.ReadFromJsonAsync<JsonElement>();
        return quote.GetProperty("id").GetInt32();
    }

    private static async Task<string?> ReadMessageAsync(HttpResponseMessage response)
    {
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.EnumerateObject().Should().ContainSingle();
        return body.GetProperty("message").GetString();
    }

    private static async Task ExecuteSqlAsync(IntegrationTestApplication app, string sql)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        await dbContext.Database.ExecuteSqlRawAsync(sql);
    }

    private static async Task AssertCountsAsync(
        IntegrationTestApplication app,
        int likes,
        int events)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        (await dbContext.QuoteLikes.CountAsync()).Should().Be(likes);
        (await dbContext.OutboxMessages.CountAsync()).Should().Be(events);
    }
}
