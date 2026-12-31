using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using QuotesApi.Data;
using QuotesApi.Infrastructure;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Unit.Messaging;

public class IdempotentMessageProcessorTests
{
    private static readonly QuoteLikedEvent QuoteLiked = new(
        Guid.NewGuid(), QuoteLikedEvent.TypeName, 25, 7, OutboxTestDatabase.Start);

    [Fact]
    public void ProcessedMessages_HasUniqueKeyOnConsumerNameAndMessageId()
    {
        using var dbContext = new ApplicationDbContext(
            new DbContextOptionsBuilder<ApplicationDbContext>().UseSqlite().Options);

        dbContext.Model.FindEntityType(typeof(ProcessedMessage))!
            .FindPrimaryKey()!.Properties.Select(property => property.Name)
            .Should().Equal("ConsumerName", "MessageId");
    }

    [Fact]
    public async Task FirstDelivery_CommitsChangeAndRecord_DuplicateChangesNothing()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();

        (await ProcessAsync(database, "consumer-a", AddOneLike)).Should().BeTrue();
        (await ProcessAsync(database, "consumer-a", AddOneLike)).Should().BeFalse();

        await using var dbContext = database.CreateDbContext();
        (await dbContext.QuoteAnalytics.SingleAsync()).TotalLikeEvents.Should().Be(1);
        var record = await dbContext.ProcessedMessages.SingleAsync();
        record.ConsumerName.Should().Be("consumer-a");
        record.MessageId.Should().Be(QuoteLiked.MessageId);
        record.ProcessedAt.Should().Be(database.Clock.UtcNow);
    }
    [Fact]
    public async Task PublisherRetry_DeliversSameMessageTwice_ConsumerAppliesChangeOnlyOnce()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();

        var message = await database.AddMessageAsync();
        var sender = new FakeServiceBusSender();
        await database.ExecuteSqlAsync(
            "CREATE TRIGGER RejectPublished BEFORE UPDATE ON OutboxMessages " +
            "WHEN NEW.PublishedAtUtc IS NOT NULL " +
            "BEGIN SELECT RAISE(ABORT, 'database unavailable'); END;");

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        (await database.GetMessageAsync(message.Id))
            .PublishedAtUtc.Should().BeNull();
        await database.ExecuteSqlAsync("DROP TRIGGER RejectPublished");
        database.Clock.Advance(OutboxPublisher.ClaimDuration);
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);
        sender.Sent.Should().HaveCount(2);
        sender.Sent[0].MessageId.Should().Be(message.MessageId.ToString());
        sender.Sent[1].MessageId.Should().Be(message.MessageId.ToString());
        var firstEvent = QuoteLikedEvent.Parse(
            sender.Sent[0].Body,
            sender.Sent[0].MessageId);

        var secondEvent = QuoteLikedEvent.Parse(
            sender.Sent[1].Body,
            sender.Sent[1].MessageId);

        var firstProcessed = await ProcessAsync(
            database,
            "QuoteAnalytics",
            _ => AddOneLike(_),
            firstEvent);
        var secondProcessed = await ProcessAsync(
            database,
            "QuoteAnalytics",
            _ => AddOneLike(_),
            secondEvent);
        firstProcessed.Should().BeTrue();
        secondProcessed.Should().BeFalse();

        await using var dbContext = database.CreateDbContext();
        var analytics = await dbContext.QuoteAnalytics.SingleAsync();
        analytics.TotalLikeEvents.Should().Be(1);

        var processedCount = await dbContext.ProcessedMessages.CountAsync();
        processedCount.Should().Be(1);
    }

    [Fact]
    public async Task SameMessage_IsProcessedByEachConsumer()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();

        (await ProcessAsync(database, "consumer-a", AddOneLike)).Should().BeTrue();
        (await ProcessAsync(database, "consumer-b", _ => Task.CompletedTask)).Should().BeTrue();

        await using var dbContext = database.CreateDbContext();
        (await dbContext.ProcessedMessages.CountAsync()).Should().Be(2);
    }

    [Fact]
    public async Task WhenBusinessChangeFails_NothingIsKept_AndRetrySucceeds()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();

        var act = () => ProcessAsync(database, "consumer-a", async dbContext =>
        {
            await AddOneLike(dbContext);
            await dbContext.SaveChangesAsync();
            throw new InvalidOperationException("failed after writing");
        });

        await act.Should().ThrowAsync<InvalidOperationException>();
        await AssertEmptyAsync(database);

        (await ProcessAsync(database, "consumer-a", AddOneLike)).Should().BeTrue();
    }

    [Fact]
    public async Task UniqueViolationInBusinessChange_IsAFailure_NotADuplicate()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        await ProcessAsync(database, "other-consumer", AddOneLike);

        // The analytics row already exists, so this insert breaks its primary key.
        var act = () => ProcessAsync(database, "consumer-a", AddOneLike);

        (await act.Should().ThrowAsync<DbUpdateException>())
            .Which.IsUniqueConstraintViolation().Should().BeTrue();
        await using var dbContext = database.CreateDbContext();
        (await dbContext.ProcessedMessages.SingleAsync())
            .ConsumerName.Should().Be("other-consumer");
    }

    [Fact]
    public async Task OtherUniqueViolationWhileSavingRecord_IsNotADuplicate()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();

        // Makes the record's own insert fail on a different table's unique key.
        await database.ExecuteSqlAsync(
            """
            CREATE TABLE Unrelated (Id INTEGER PRIMARY KEY);
            INSERT INTO Unrelated VALUES (1);
            CREATE TRIGGER BreakUnrelated AFTER INSERT ON ProcessedMessages
            BEGIN INSERT INTO Unrelated VALUES (1); END;
            """);

        var act = () => ProcessAsync(database, "consumer-a", AddOneLike);

        (await act.Should().ThrowAsync<DbUpdateException>())
            .Which.IsUniqueConstraintViolation().Should().BeTrue();
        await AssertEmptyAsync(database);
    }

    [Theory]
    [InlineData("CREATE UNIQUE INDEX IX_Other ON ProcessedMessages (ConsumerName)")]
    [InlineData("CREATE UNIQUE INDEX IX_Other ON ProcessedMessages (ConsumerName, ProcessedAt)")]
    public async Task OtherUniqueIndexOnProcessedMessages_IsNotADuplicate(string createIndex)
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        await database.ExecuteSqlAsync(createIndex);
        await ProcessAsync(database, "consumer-a", AddOneLike);

        // A new MessageId, so only the extra index can reject the record.
        var act = () => ProcessAsync(
            database,
            "consumer-a",
            _ => Task.CompletedTask,
            QuoteLiked with { MessageId = Guid.NewGuid() });

        (await act.Should().ThrowAsync<DbUpdateException>())
            .Which.IsUniqueConstraintViolation().Should().BeTrue();
        await using var dbContext = database.CreateDbContext();
        (await dbContext.ProcessedMessages.SingleAsync())
            .MessageId.Should().Be(QuoteLiked.MessageId);
    }

    private static Task AddOneLike(ApplicationDbContext dbContext)
    {
        dbContext.QuoteAnalytics.Add(
            new QuoteAnalytics(QuoteLiked.QuoteId, 1, OutboxTestDatabase.Start));
        return Task.CompletedTask;
    }

    private static async Task<bool> ProcessAsync(
        OutboxTestDatabase database,
        string consumerName,
        Func<ApplicationDbContext, Task> change,
        QuoteLikedEvent? quoteLiked = null)
    {
        await using var dbContext = database.CreateDbContext();
        return await new IdempotentMessageProcessor(dbContext, database.Clock).ProcessAsync(
            new TestHandler(consumerName, () => change(dbContext)),
            quoteLiked ?? QuoteLiked,
            CancellationToken.None);
    }

    private static async Task AssertEmptyAsync(OutboxTestDatabase database)
    {
        await using var dbContext = database.CreateDbContext();
        (await dbContext.ProcessedMessages.CountAsync()).Should().Be(0);
        (await dbContext.QuoteAnalytics.CountAsync()).Should().Be(0);
    }

    private sealed class TestHandler(string consumerName, Func<Task> apply) : IQuoteLikedHandler
    {
        public string ConsumerName => consumerName;

        public Task ApplyAsync(QuoteLikedEvent quoteLiked, CancellationToken cancellationToken) =>
            apply();
    }
}
