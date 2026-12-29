using FluentAssertions;
using Azure.Messaging.ServiceBus;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Infrastructure;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Integration;

// Uses temporary databases and an in-memory receiver. Nothing here contacts Azure.
[Collection("SQL Server integration tests")]
public sealed class QuoteLikedConsumerIntegrationTests
{
    private const int UserId = 7;
    private const int QuoteId = 25;

    private readonly SqlServerFixture _fixture;

    public QuoteLikedConsumerIntegrationTests(SqlServerFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public void Application_ByDefault_DoesNotRegisterConsumers()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        using var scope = app.Services.CreateScope();

        scope.ServiceProvider.GetService<ServiceBusClient>().Should().BeNull();
        scope.ServiceProvider.GetService<IdempotentMessageProcessor>().Should().BeNull();
        app.Services.GetServices<IHostedService>()
            .Should().NotContain(service => service.GetType().Namespace == "QuotesApi.Messaging");
    }

    [Fact]
    public async Task Migration_CreatesUniqueKeyOnConsumerNameAndMessageId()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await using var scope = app.Services.CreateAsyncScope();

        var columns = await GetDbContext(scope).Database.SqlQueryRaw<string>(
                """
                SELECT c.name AS Value
                FROM sys.indexes i
                JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                WHERE i.name = 'PK_ProcessedMessages' AND i.is_unique = 1
                """)
            .ToListAsync();

        columns.Should().BeEquivalentTo("ConsumerName", "MessageId");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ConcurrentDuplicates_ApplyOneChangePerConsumer(bool readCommittedSnapshot)
    {
        const int rounds = 10;
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);
        await AddCollectionAsync(app);

        for (var round = 1; round <= rounds; round++)
        {
            var quoteLiked = CreateEvent();
            using var start = new Barrier(4);

            var results = await Task.WhenAll(
                RunTogether<QuoteAnalyticsHandler>(app, quoteLiked, start),
                RunTogether<QuoteAnalyticsHandler>(app, quoteLiked, start),
                RunTogether<CollectionActivityHandler>(app, quoteLiked, start),
                RunTogether<CollectionActivityHandler>(app, quoteLiked, start));

            results[..2].Should().BeEquivalentTo([true, false]);
            results[2..].Should().BeEquivalentTo([true, false]);
            await AssertCountsAsync(app, likes: round, activities: round, processed: round * 2);
        }
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public async Task Duplicate_WaitsForFirstDelivery_ThenSkipsOrTakesOver(
        bool readCommittedSnapshot,
        bool firstSucceeds)
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);
        var quoteLiked = CreateEvent();
        var firstHasRecord = new TaskCompletionSource();
        var finishFirst = new TaskCompletionSource();

        // The first delivery pauses after saving its record, before committing.
        await using var firstScope = app.Services.CreateAsyncScope();
        var first = CreateProcessor(firstScope, app.Clock).ProcessAsync(
            new PausingHandler(
                CreateHandler<QuoteAnalyticsHandler>(firstScope, app.Clock),
                firstHasRecord,
                finishFirst.Task),
            quoteLiked,
            CancellationToken.None);
        await firstHasRecord.Task.WaitAsync(TimeSpan.FromSeconds(20));

        var second = ProcessAsync<QuoteAnalyticsHandler>(app, quoteLiked);
        await Task.Delay(TimeSpan.FromSeconds(1));
        second.IsCompleted.Should().BeFalse("the first delivery has not finished");

        if (firstSucceeds)
        {
            finishFirst.SetResult();
            (await first).Should().BeTrue();
        }
        else
        {
            finishFirst.SetException(new InvalidOperationException("first delivery failed"));
            await FluentActions.Awaiting(() => first)
                .Should().ThrowAsync<InvalidOperationException>();
        }

        (await second.WaitAsync(TimeSpan.FromSeconds(20))).Should().Be(!firstSucceeds);
        await AssertCountsAsync(app, likes: 1, activities: 0, processed: 1);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DifferentFirstLikes_Colliding_AreBothCountedAfterRetry(
        bool readCommittedSnapshot)
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);
        var winner = CreateEvent();
        var loser = CreateEvent();

        // Inserts the winner's analytics row at the worst moment: after the loser
        // saw that no row exists, and before the loser inserts its own.
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var act = () => CreateProcessor(scope, app.Clock).ProcessAsync(
                new ThenRunHandler(
                    CreateHandler<QuoteAnalyticsHandler>(scope, app.Clock),
                    () => InsertAnalyticsRowAsync(app)),
                loser,
                CancellationToken.None);

            (await act.Should().ThrowAsync<DbUpdateException>())
                .Which.IsUniqueConstraintViolation().Should().BeTrue();
        }

        // Not mistaken for a duplicate: the loser left no record behind.
        await AssertCountsAsync(app, likes: 1, activities: 0, processed: 0);

        (await ProcessAsync<QuoteAnalyticsHandler>(app, loser)).Should().BeTrue();
        await AssertCountsAsync(app, likes: 2, activities: 0, processed: 1);

        // Real simultaneous first likes for another quote, retried as Service Bus would.
        using var start = new Barrier(2);
        await Task.WhenAll(new[] { winner, CreateEvent() }.Select(async quoteLiked =>
        {
            var other = quoteLiked with { QuoteId = 99 };
            try
            {
                await RunTogether<QuoteAnalyticsHandler>(app, other, start);
            }
            catch (Exception exception) when (exception is DbUpdateException or SqlException)
            {
                await ProcessAsync<QuoteAnalyticsHandler>(app, other);
            }
        }));
        await AssertCountsAsync(app, likes: 4, activities: 0, processed: 3);
    }

    // SQL Server reports a unique index as error 2601 and a constraint as 2627.
    [Theory]
    [InlineData("CREATE UNIQUE INDEX IX_Other ON ProcessedMessages (ConsumerName)", 2601)]
    [InlineData("ALTER TABLE ProcessedMessages ADD CONSTRAINT PK_ProcessedMessages_Other UNIQUE (ConsumerName)", 2627)]
    public async Task OtherUniqueKeyOnProcessedMessages_IsNotADuplicate(
        string createKey,
        int expectedError)
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await ExecuteSqlAsync(app, createKey);
        var first = CreateEvent();
        (await ProcessAsync<QuoteAnalyticsHandler>(app, first)).Should().BeTrue();

        // The original key still identifies a real duplicate.
        (await ProcessAsync<QuoteAnalyticsHandler>(app, first)).Should().BeFalse();

        // A new MessageId, so only the extra key can reject the record.
        var act = () => ProcessAsync<QuoteAnalyticsHandler>(app, CreateEvent());

        (await act.Should().ThrowAsync<DbUpdateException>())
            .Which.InnerException.Should().BeOfType<SqlException>()
            .Which.Number.Should().Be(expectedError);
        await AssertCountsAsync(app, likes: 1, activities: 0, processed: 1);
    }

    [Fact]
    public async Task FailedBusinessChange_RollsBackEverything_AndRetrySucceeds()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await AddCollectionAsync(app);
        var quoteLiked = CreateEvent();
        await ExecuteSqlAsync(app,
            "ALTER TABLE CollectionActivities ADD CONSTRAINT CK_Test_Reject CHECK (1 = 0)");

        await FluentActions
            .Awaiting(() => ProcessAsync<CollectionActivityHandler>(app, quoteLiked))
            .Should().ThrowAsync<DbUpdateException>();
        await AssertCountsAsync(app, likes: 0, activities: 0, processed: 0);

        await ExecuteSqlAsync(app,
            "ALTER TABLE CollectionActivities DROP CONSTRAINT CK_Test_Reject");
        (await ProcessAsync<CollectionActivityHandler>(app, quoteLiked)).Should().BeTrue();
        await AssertCountsAsync(app, likes: 0, activities: 1, processed: 1);
    }

    // Demonstrates exhausted deliveries with an in-memory stand-in for Service Bus.
    // It assumes a limit of 5, which must still be set on the real subscriptions.
    [Fact]
    public async Task RepeatedFailure_ReachesOnlyThatConsumersDeadLetterQueue()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await AddCollectionAsync(app);
        await ExecuteSqlAsync(app,
            "ALTER TABLE QuoteAnalytics ADD CONSTRAINT CK_Test_Reject CHECK (1 = 0)");
        var quoteLiked = CreateEvent();

        var analytics = await DeliverAsync<QuoteAnalyticsHandler>(app, quoteLiked);
        var activity = await DeliverAsync<CollectionActivityHandler>(app, quoteLiked);

        analytics.Abandoned.Should().Be(5);
        analytics.Completed.Should().BeFalse();
        analytics.DeadLetterReason.Should().Be("MaxDeliveryCountExceeded");
        activity.Abandoned.Should().Be(0);
        activity.Completed.Should().BeTrue();
        await AssertCountsAsync(app, likes: 0, activities: 1, processed: 1);

        // Recovery: fix the cause and send the same MessageId to both again.
        await ExecuteSqlAsync(app, "ALTER TABLE QuoteAnalytics DROP CONSTRAINT CK_Test_Reject");
        (await DeliverAsync<QuoteAnalyticsHandler>(app, quoteLiked)).Completed.Should().BeTrue();
        (await DeliverAsync<CollectionActivityHandler>(app, quoteLiked)).Completed.Should().BeTrue();
        await AssertCountsAsync(app, likes: 1, activities: 1, processed: 2);
    }

    private static QuoteLikedEvent CreateEvent() =>
        new(
            Guid.NewGuid(),
            QuoteLikedEvent.TypeName,
            QuoteId,
            UserId,
            new DateTimeOffset(2026, 12, 9, 11, 0, 0, TimeSpan.Zero));

    private static ApplicationDbContext GetDbContext(AsyncServiceScope scope) =>
        scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

    private static IdempotentMessageProcessor CreateProcessor(
        AsyncServiceScope scope,
        IClock clock) =>
        new(GetDbContext(scope), clock);

    private static THandler CreateHandler<THandler>(AsyncServiceScope scope, IClock clock)
        where THandler : class, IQuoteLikedHandler =>
        ActivatorUtilities.CreateInstance<THandler>(scope.ServiceProvider, clock);

    private static async Task<bool> ProcessAsync<THandler>(
        IntegrationTestApplication app,
        QuoteLikedEvent quoteLiked)
        where THandler : class, IQuoteLikedHandler
    {
        await using var scope = app.Services.CreateAsyncScope();
        return await CreateProcessor(scope, app.Clock).ProcessAsync(
            CreateHandler<THandler>(scope, app.Clock),
            quoteLiked,
            CancellationToken.None);
    }

    private static Task<bool> RunTogether<THandler>(
        IntegrationTestApplication app,
        QuoteLikedEvent quoteLiked,
        Barrier start)
        where THandler : class, IQuoteLikedHandler =>
        Task.Factory.StartNew(
            () =>
            {
                start.SignalAndWait(TimeSpan.FromSeconds(30)).Should().BeTrue();
                return ProcessAsync<THandler>(app, quoteLiked);
            },
            TaskCreationOptions.LongRunning).Unwrap();

    private static async Task<InMemoryDelivery> DeliverAsync<THandler>(
        IntegrationTestApplication app,
        QuoteLikedEvent quoteLiked)
        where THandler : class, IQuoteLikedHandler
    {
        await using var provider = new ServiceCollection()
            .AddScoped(_ => app.Services.CreateScope())
            .AddScoped(services => services.GetRequiredService<IServiceScope>()
                .ServiceProvider.GetRequiredService<ApplicationDbContext>())
            .AddSingleton<IClock>(app.Clock)
            .AddScoped<IdempotentMessageProcessor>()
            .AddScoped<THandler>()
            .BuildServiceProvider();
        using var worker = new QuoteLikedConsumerWorker<THandler>(
            client: null!,
            "quotes-events",
            "test-subscription",
            provider.GetRequiredService<IServiceScopeFactory>(),
            new NoWaitTimeProvider(),
            NullLogger<QuoteLikedConsumerWorker<THandler>>.Instance);
        var delivery = new InMemoryDelivery();
        await delivery.RunAsync(quoteLiked, worker.HandleMessageAsync);
        return delivery;
    }

    private static async Task AddCollectionAsync(IntegrationTestApplication app)
    {
        var collection = new Collection("Favourites", UserId, app.Clock.UtcNow);
        collection.AddItem(QuoteId, app.Clock.UtcNow);
        await using var scope = app.Services.CreateAsyncScope();
        GetDbContext(scope).Collections.Add(collection);
        await GetDbContext(scope).SaveChangesAsync();
    }

    private static async Task InsertAnalyticsRowAsync(IntegrationTestApplication app)
    {
        await using var scope = app.Services.CreateAsyncScope();
        GetDbContext(scope).QuoteAnalytics.Add(
            new QuoteAnalytics(QuoteId, 1, app.Clock.UtcNow));
        await GetDbContext(scope).SaveChangesAsync();
    }

    private static async Task AssertCountsAsync(
        IntegrationTestApplication app,
        long likes,
        int activities,
        int processed)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = GetDbContext(scope);
        (await dbContext.QuoteAnalytics.SumAsync(row => row.TotalLikeEvents)).Should().Be(likes);
        (await dbContext.CollectionActivities.CountAsync()).Should().Be(activities);
        (await dbContext.ProcessedMessages.CountAsync()).Should().Be(processed);
    }

    private static async Task ExecuteSqlAsync(IntegrationTestApplication app, string sql)
    {
        await using var scope = app.Services.CreateAsyncScope();
        AssertTemporaryDatabase(GetDbContext(scope));
        await GetDbContext(scope).Database.ExecuteSqlRawAsync(sql);
    }

    private static async Task SetReadCommittedSnapshotAsync(
        IntegrationTestApplication app,
        bool enabled)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = GetDbContext(scope);
        AssertTemporaryDatabase(dbContext);

        await dbContext.Database.ExecuteSqlRawAsync(enabled
            ? "ALTER DATABASE CURRENT SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE"
            : "ALTER DATABASE CURRENT SET READ_COMMITTED_SNAPSHOT OFF WITH ROLLBACK IMMEDIATE");
        SqlConnection.ClearAllPools();

        (await dbContext.Database.SqlQueryRaw<bool>(
                "SELECT is_read_committed_snapshot_on AS Value FROM sys.databases WHERE database_id = DB_ID()")
            .SingleAsync()).Should().Be(enabled);
    }

    private static void AssertTemporaryDatabase(ApplicationDbContext dbContext) =>
        dbContext.Database.GetDbConnection().Database.Should().StartWith("QuotesIntegration_");

    private sealed class PausingHandler(
        IQuoteLikedHandler inner,
        TaskCompletionSource reached,
        Task resume) : IQuoteLikedHandler
    {
        public string ConsumerName => inner.ConsumerName;

        public async Task ApplyAsync(QuoteLikedEvent quoteLiked, CancellationToken cancellationToken)
        {
            reached.SetResult();
            await resume;
            await inner.ApplyAsync(quoteLiked, cancellationToken);
        }
    }

    private sealed class ThenRunHandler(IQuoteLikedHandler inner, Func<Task> then) : IQuoteLikedHandler
    {
        public string ConsumerName => inner.ConsumerName;

        public async Task ApplyAsync(QuoteLikedEvent quoteLiked, CancellationToken cancellationToken)
        {
            await inner.ApplyAsync(quoteLiked, cancellationToken);
            await then();
        }
    }

    // Redelivers abandoned messages and dead-letters after 5 deliveries, as a
    // subscription with that limit is documented to do.
    private sealed class InMemoryDelivery : ServiceBusReceiver
    {
        private const int MaxDeliveryCount = 5;

        public int Abandoned { get; private set; }

        public bool Completed { get; private set; }

        public string? DeadLetterReason { get; private set; }

        public async Task RunAsync(
            QuoteLikedEvent quoteLiked,
            Func<ProcessMessageEventArgs, Task> handle)
        {
            for (var delivery = 1; delivery <= MaxDeliveryCount; delivery++)
            {
                await handle(new ProcessMessageEventArgs(
                    ServiceBusModelFactory.ServiceBusReceivedMessage(
                        body: BinaryData.FromString(quoteLiked.ToJson()),
                        messageId: quoteLiked.MessageId.ToString(),
                        lockTokenGuid: Guid.NewGuid(),
                        deliveryCount: delivery,
                        lockedUntil: DateTimeOffset.UtcNow.AddMinutes(5)),
                    this,
                    CancellationToken.None));

                if (Completed || DeadLetterReason is not null)
                    return;
            }

            DeadLetterReason = "MaxDeliveryCountExceeded";
        }

        public override Task CompleteMessageAsync(
            ServiceBusReceivedMessage message,
            CancellationToken cancellationToken = default)
        {
            Completed = true;
            return Task.CompletedTask;
        }

        public override Task AbandonMessageAsync(
            ServiceBusReceivedMessage message,
            IDictionary<string, object>? propertiesToModify = null,
            CancellationToken cancellationToken = default)
        {
            Abandoned++;
            return Task.CompletedTask;
        }

        public override Task DeadLetterMessageAsync(
            ServiceBusReceivedMessage message,
            string deadLetterReason,
            string? deadLetterErrorDescription = null,
            CancellationToken cancellationToken = default)
        {
            DeadLetterReason = deadLetterReason;
            return Task.CompletedTask;
        }
    }

    // Skips the pause between deliveries.
    private sealed class NoWaitTimeProvider : TimeProvider
    {
        public override ITimer CreateTimer(
            TimerCallback callback,
            object? state,
            TimeSpan dueTime,
            TimeSpan period) =>
            base.CreateTimer(callback, state, TimeSpan.Zero, period);
    }
}
