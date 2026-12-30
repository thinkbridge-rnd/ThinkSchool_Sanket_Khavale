using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Unit.Messaging;

// Runs both handlers through the real processor, as the workers do.
public class QuoteLikedHandlerTests
{
    private const int UserId = 7;
    private const int OtherUserId = 8;
    private const int QuoteId = 25;

    private static readonly DateTimeOffset LikedAt = OutboxTestDatabase.Start;
    private static readonly DateTimeOffset ProcessedAt = LikedAt.AddMinutes(10);

    [Fact]
    public async Task Analytics_CountsEachLikeEventPerQuote()
    {
        await using var database = await CreateDatabaseAsync();

        await ProcessAnalyticsAsync(database, CreateEvent());
        database.Clock.Advance(TimeSpan.FromMinutes(1));
        await ProcessAnalyticsAsync(database, CreateEvent(userId: OtherUserId));
        await ProcessAnalyticsAsync(database, CreateEvent(quoteId: 99));

        await using var dbContext = database.CreateDbContext();
        var rows = await dbContext.QuoteAnalytics.OrderBy(row => row.QuoteId).ToListAsync();
        rows.Select(row => (row.QuoteId, row.TotalLikeEvents))
            .Should().Equal((QuoteId, 2L), (99, 1L));
        rows[0].UpdatedAt.Should().Be(ProcessedAt.AddMinutes(1));
    }

    [Fact]
    public async Task Activity_QuoteStillInCollection_RecordsActivityWithBothTimes()
    {
        await using var database = await CreateDatabaseAsync();
        var collectionId = await AddCollectionAsync(database, UserId, QuoteId);
        var quoteLiked = CreateEvent();

        await ProcessActivityAsync(database, quoteLiked);

        var activity = (await GetActivitiesAsync(database)).Should().ContainSingle().Subject;
        activity.CollectionId.Should().Be(collectionId);
        activity.QuoteId.Should().Be(QuoteId);
        activity.UserId.Should().Be(UserId);
        activity.ActivityType.Should().Be("QuoteLiked");
        activity.MessageId.Should().Be(quoteLiked.MessageId);
        activity.OccurredAt.Should().Be(LikedAt);
        activity.CreatedAt.Should().Be(ProcessedAt);
    }

    [Fact]
    public async Task Activity_QuoteRemovedBeforeProcessing_RecordsNothing_EvenIfAddedBackLater()
    {
        await using var database = await CreateDatabaseAsync();
        var collectionId = await AddCollectionAsync(database, UserId, QuoteId);
        var quoteLiked = CreateEvent();
        await ChangeCollectionAsync(database, collectionId,
            collection => collection.RemoveItem(QuoteId, LikedAt.AddMinutes(1)));

        (await ProcessActivityAsync(database, quoteLiked)).Should().BeTrue();

        (await GetActivitiesAsync(database)).Should().BeEmpty();

        // The message is processed, so a redelivery does not look again.
        await ChangeCollectionAsync(database, collectionId,
            collection => collection.AddItem(QuoteId, LikedAt.AddMinutes(2)));
        (await ProcessActivityAsync(database, quoteLiked)).Should().BeFalse();
        (await GetActivitiesAsync(database)).Should().BeEmpty();
    }

    [Fact]
    public async Task Activity_QuoteAddedAfterLike_RecordsActivity()
    {
        await using var database = await CreateDatabaseAsync();
        var collectionId = await AddCollectionAsync(database, UserId);
        var quoteLiked = CreateEvent();
        await ChangeCollectionAsync(database, collectionId,
            collection => collection.AddItem(QuoteId, LikedAt.AddMinutes(1)));

        await ProcessActivityAsync(database, quoteLiked);

        (await GetActivitiesAsync(database)).Should().ContainSingle()
            .Which.CollectionId.Should().Be(collectionId);
    }

    [Fact]
    public async Task Activity_UsesAllMatchingCollectionsOfThatUserOnly()
    {
        await using var database = await CreateDatabaseAsync();
        var first = await AddCollectionAsync(database, UserId, QuoteId);
        var second = await AddCollectionAsync(database, UserId, 1, QuoteId);
        await AddCollectionAsync(database, UserId, 1, 2);
        var otherUsers = await AddCollectionAsync(database, OtherUserId, QuoteId);

        await ProcessActivityAsync(database, CreateEvent());

        (await GetActivitiesAsync(database)).Select(activity => activity.CollectionId)
            .Should().BeEquivalentTo([first, second]);

        await using var dbContext = database.CreateDbContext();
        var untouched = await dbContext.Collections.SingleAsync(row => row.Id == otherUsers);
        untouched.UpdatedAt.Should().Be(LikedAt);
        untouched.Items.Should().ContainSingle();
    }

    private static async Task<OutboxTestDatabase> CreateDatabaseAsync()
    {
        var database = await OutboxTestDatabase.CreateAsync();
        database.Clock.UtcNow = ProcessedAt;
        return database;
    }

    private static QuoteLikedEvent CreateEvent(int quoteId = QuoteId, int userId = UserId) =>
        new(Guid.NewGuid(), QuoteLikedEvent.TypeName, quoteId, userId, LikedAt);

    private static async Task<bool> ProcessAnalyticsAsync(
        OutboxTestDatabase database,
        QuoteLikedEvent quoteLiked)
    {
        await using var dbContext = database.CreateDbContext();
        return await new IdempotentMessageProcessor(dbContext, database.Clock).ProcessAsync(
            new QuoteAnalyticsHandler(dbContext, database.Clock),
            quoteLiked,
            CancellationToken.None);
    }

    private static async Task<bool> ProcessActivityAsync(
        OutboxTestDatabase database,
        QuoteLikedEvent quoteLiked)
    {
        await using var dbContext = database.CreateDbContext();
        return await new IdempotentMessageProcessor(dbContext, database.Clock).ProcessAsync(
            new CollectionActivityHandler(dbContext, database.Clock),
            quoteLiked,
            CancellationToken.None);
    }

    private static async Task<int> AddCollectionAsync(
        OutboxTestDatabase database,
        int ownerId,
        params int[] quoteIds)
    {
        var collection = new Collection("Favourites", ownerId, LikedAt);
        foreach (var quoteId in quoteIds)
            collection.AddItem(quoteId, LikedAt);

        await using var dbContext = database.CreateDbContext();
        dbContext.Collections.Add(collection);
        await dbContext.SaveChangesAsync();
        return collection.Id;
    }

    private static async Task ChangeCollectionAsync(
        OutboxTestDatabase database,
        int collectionId,
        Action<Collection> change)
    {
        await using var dbContext = database.CreateDbContext();
        change(await dbContext.Collections.SingleAsync(row => row.Id == collectionId));
        await dbContext.SaveChangesAsync();
    }

    private static async Task<List<CollectionActivity>> GetActivitiesAsync(
        OutboxTestDatabase database)
    {
        await using var dbContext = database.CreateDbContext();
        return await dbContext.CollectionActivities.ToListAsync();
    }
}
