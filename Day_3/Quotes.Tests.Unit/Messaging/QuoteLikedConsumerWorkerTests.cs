using Azure.Messaging.ServiceBus;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Unit.Messaging;

public class QuoteLikedConsumerWorkerTests
{
    private static readonly QuoteLikedEvent QuoteLiked = new(
        Guid.NewGuid(), QuoteLikedEvent.TypeName, 25, 7, OutboxTestDatabase.Start);

    [Fact]
    public async Task ValidMessage_IsCompletedOnlyAfterCommit()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        long? likesWhenCompleted = null;
        context.Receiver.OnComplete = async () => likesWhenCompleted = await context.CountLikesAsync();

        await context.HandleAsync<QuoteAnalyticsHandler>();

        context.Receiver.Actions.Should().Equal("complete");
        likesWhenCompleted.Should().Be(1);
    }

    [Fact]
    public async Task WhenCompletionFailsAfterCommit_RedeliveryIsCompletedWithoutSecondChange()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.Receiver.OnComplete = () => throw new ServiceBusException(
            "lock lost", ServiceBusFailureReason.MessageLockLost);
        await context.HandleAsync<QuoteAnalyticsHandler>();

        context.Receiver.OnComplete = null;
        await context.HandleAsync<QuoteAnalyticsHandler>(deliveryCount: 2);

        context.Receiver.Actions.Should().Equal("complete", "complete");
        (await context.CountLikesAsync()).Should().Be(1);
    }

    [Theory]
    [InlineData("not json", "InvalidPayload")]
    [InlineData("""{"eventType":"QuoteUnliked"}""", "UnsupportedEventType")]
    public async Task InvalidMessage_IsDeadLetteredAtOnceWithoutTouchingDatabase(
        string body,
        string reason)
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.DatabaseAvailable = () => false;

        await context.HandleAsync<QuoteAnalyticsHandler>(body: body);

        context.Receiver.Actions.Should().Equal($"dead-letter {reason}");
        context.Time.Delays.Should().BeEmpty();
    }

    [Fact]
    public async Task RepeatedFailure_IsAbandonedWithGrowingDelay_AndNeverCompleted()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        await context.RejectAnalyticsAsync();

        for (var delivery = 1; delivery <= 5; delivery++)
            await context.HandleAsync<QuoteAnalyticsHandler>(delivery);

        // Service Bus, not this code, moves the message to the DLQ after the last one.
        context.Receiver.Actions.Should().Equal(Enumerable.Repeat("abandon", 5));
        context.Time.Delays.Select(delay => delay.TotalSeconds).Should().Equal(1, 2, 4, 8, 8);
        (await context.CountProcessedAsync()).Should().Be(0);
    }

    [Fact]
    public async Task AnalyticsFailure_DoesNotAffectActivityConsumer()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        await context.RejectAnalyticsAsync();
        await context.AddCollectionAsync();

        await context.HandleAsync<QuoteAnalyticsHandler>();
        await context.HandleAsync<CollectionActivityHandler>();

        context.Receiver.Actions.Should().Equal("abandon", "complete");
        await using var dbContext = context.Database.CreateDbContext();
        (await dbContext.CollectionActivities.CountAsync()).Should().Be(1);
        (await dbContext.ProcessedMessages.SingleAsync())
            .ConsumerName.Should().Be("collection-activity");
    }

    [Fact]
    public async Task DatabaseOutage_HoldsMessage_ThenProcessesItWhenDatabaseReturns()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.DatabaseAvailable = () => context.Time.Elapsed >= TimeSpan.FromSeconds(60);

        await context.HandleAsync<QuoteAnalyticsHandler>();

        context.Receiver.Actions.Should().Equal("complete");
        context.Time.Delays.Should().HaveCount(12)
            .And.OnlyContain(delay => delay == TimeSpan.FromSeconds(5));
        (await context.CountLikesAsync()).Should().Be(1);
    }

    [Fact]
    public async Task LongDatabaseOutage_IsAbandonedAfterFourMinutes()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.DatabaseAvailable = () => false;

        await context.HandleAsync<QuoteAnalyticsHandler>();

        context.Receiver.Actions.Should().Equal("abandon");
        context.Time.Elapsed.Should().Be(TimeSpan.FromMinutes(4));
        QuoteLikedConsumerWorker<QuoteAnalyticsHandler>.MaxDatabaseWait.Should()
            .BeLessThan(QuoteLikedConsumerWorker<QuoteAnalyticsHandler>.MaxLockRenewal);
    }

    [Fact]
    public async Task LockLostDuringOutage_StopsAtOnceWithoutSettling()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.DatabaseAvailable = () => false;
        var args = context.CreateArgs();
        context.Time.OnDelay = () =>
        {
            if (context.Time.Delays.Count == 3)
                args.LoseLock();
        };

        await context.HandleAsync<QuoteAnalyticsHandler>(args);

        context.Receiver.Actions.Should().BeEmpty();
        context.Time.Delays.Should().HaveCount(3);
    }

    [Fact]
    public async Task ShutdownDuringOutage_AbandonsAtOnce()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        context.DatabaseAvailable = () => false;
        using var shutdown = new CancellationTokenSource();
        context.Time.OnDelay = shutdown.Cancel;

        await context.HandleAsync<QuoteAnalyticsHandler>(
            context.CreateArgs(cancellationToken: shutdown.Token));

        context.Receiver.Actions.Should().Equal("abandon");
        context.Time.Delays.Should().ContainSingle();
    }

    [Fact]
    public async Task Worker_UsesPeekLockOnItsSubscription_AndStopsCleanly()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        var started = new TaskCompletionSource();
        var processor = Substitute.For<ServiceBusProcessor>();
        processor.StartProcessingAsync(Arg.Any<CancellationToken>())
            .Returns(Task.CompletedTask)
            .AndDoes(_ => started.TrySetResult());
        var client = Substitute.For<ServiceBusClient>();
        ServiceBusProcessorOptions? options = null;
        client.CreateProcessor(
                "quotes-events", "quote-analytics", Arg.Do<ServiceBusProcessorOptions>(value => options = value))
            .Returns(processor);
        using var worker = context.CreateWorker<QuoteAnalyticsHandler>(client);

        await worker.StartAsync(CancellationToken.None);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await worker.StopAsync(CancellationToken.None);

        options!.ReceiveMode.Should().Be(ServiceBusReceiveMode.PeekLock);
        options.AutoCompleteMessages.Should().BeFalse();
        options.MaxConcurrentCalls.Should().Be(1);
        options.PrefetchCount.Should().Be(0);
        options.MaxAutoLockRenewalDuration.Should().Be(TimeSpan.FromMinutes(5));
        await processor.Received(1).StopProcessingAsync(Arg.Any<CancellationToken>());
        worker.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
    }

    [Fact]
    public async Task Worker_WhenProcessorCannotStart_TriesAgain()
    {
        await using var context = await WorkerTestContext.CreateAsync();
        var started = new TaskCompletionSource();
        var attempts = 0;
        // As in the SDK, every attempt gets a new processor.
        ServiceBusProcessor CreateProcessor()
        {
            var processor = Substitute.For<ServiceBusProcessor>();
            processor.StartProcessingAsync(Arg.Any<CancellationToken>()).Returns(_ =>
            {
                if (++attempts == 1)
                    throw new InvalidOperationException("cannot start");

                started.TrySetResult();
                return Task.CompletedTask;
            });
            return processor;
        }

        var processors = new Queue<ServiceBusProcessor>([CreateProcessor(), CreateProcessor()]);
        var client = Substitute.For<ServiceBusClient>();
        client.CreateProcessor(
                Arg.Any<string>(), Arg.Any<string>(), Arg.Any<ServiceBusProcessorOptions>())
            .Returns(_ => processors.Dequeue());
        using var worker = context.CreateWorker<QuoteAnalyticsHandler>(client);

        await worker.StartAsync(CancellationToken.None);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await worker.StopAsync(CancellationToken.None);

        attempts.Should().Be(2);
        worker.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
    }

    private sealed class WorkerTestContext : IAsyncDisposable
    {
        private readonly ServiceProvider _provider;

        private WorkerTestContext(OutboxTestDatabase database)
        {
            Database = database;
            _provider = new ServiceCollection()
                .AddScoped(_ => DatabaseAvailable()
                    ? database.CreateDbContext()
                    : CreateUnreachableDbContext())
                .AddSingleton<IClock>(database.Clock)
                .AddScoped<IdempotentMessageProcessor>()
                .AddScoped<QuoteAnalyticsHandler>()
                .AddScoped<CollectionActivityHandler>()
                .BuildServiceProvider();
        }

        public OutboxTestDatabase Database { get; }

        public FakeReceiver Receiver { get; } = new();

        public InstantTimeProvider Time { get; } = new();

        public Func<bool> DatabaseAvailable { get; set; } = () => true;

        public static async Task<WorkerTestContext> CreateAsync() =>
            new(await OutboxTestDatabase.CreateAsync());

        public QuoteLikedConsumerWorker<THandler> CreateWorker<THandler>(ServiceBusClient? client = null)
            where THandler : class, IQuoteLikedHandler =>
            new(
                client ?? Substitute.For<ServiceBusClient>(),
                "quotes-events",
                "quote-analytics",
                _provider.GetRequiredService<IServiceScopeFactory>(),
                Time,
                NullLogger<QuoteLikedConsumerWorker<THandler>>.Instance);

        public TestMessageArgs CreateArgs(
            int deliveryCount = 1,
            string? body = null,
            CancellationToken cancellationToken = default) =>
            new(
                ServiceBusModelFactory.ServiceBusReceivedMessage(
                    body: BinaryData.FromString(body ?? QuoteLiked.ToJson()),
                    messageId: QuoteLiked.MessageId.ToString(),
                    lockTokenGuid: Guid.NewGuid(),
                    deliveryCount: deliveryCount,
                    lockedUntil: DateTimeOffset.UtcNow.AddMinutes(5)),
                Receiver,
                cancellationToken);

        public Task HandleAsync<THandler>(int deliveryCount = 1, string? body = null)
            where THandler : class, IQuoteLikedHandler =>
            HandleAsync<THandler>(CreateArgs(deliveryCount, body));

        public async Task HandleAsync<THandler>(TestMessageArgs args)
            where THandler : class, IQuoteLikedHandler
        {
            using var worker = CreateWorker<THandler>();
            await worker.HandleMessageAsync(args);
        }

        public Task RejectAnalyticsAsync() => Database.ExecuteSqlAsync(
            "CREATE TRIGGER RejectAnalytics BEFORE INSERT ON QuoteAnalytics " +
            "BEGIN SELECT RAISE(ABORT, 'rejected'); END;");

        public async Task AddCollectionAsync()
        {
            var collection = new Collection("Favourites", QuoteLiked.UserId, OutboxTestDatabase.Start);
            collection.AddItem(QuoteLiked.QuoteId, OutboxTestDatabase.Start);
            await using var dbContext = Database.CreateDbContext();
            dbContext.Collections.Add(collection);
            await dbContext.SaveChangesAsync();
        }

        public async Task<long> CountLikesAsync()
        {
            await using var dbContext = Database.CreateDbContext();
            return await dbContext.QuoteAnalytics.SumAsync(row => row.TotalLikeEvents);
        }

        public async Task<int> CountProcessedAsync()
        {
            await using var dbContext = Database.CreateDbContext();
            return await dbContext.ProcessedMessages.CountAsync();
        }

        public async ValueTask DisposeAsync()
        {
            await _provider.DisposeAsync();
            await Database.DisposeAsync();
        }

        private static ApplicationDbContext CreateUnreachableDbContext() =>
            new(new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseSqlite($"Data Source={Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"), "missing.db")};Mode=ReadWrite")
                .Options);
    }

    private sealed class TestMessageArgs(
        ServiceBusReceivedMessage message,
        ServiceBusReceiver receiver,
        CancellationToken cancellationToken)
        : ProcessMessageEventArgs(message, receiver, cancellationToken)
    {
        public void LoseLock() => OnMessageLockLostAsync(
            new MessageLockLostEventArgs(Message, exception: null)).GetAwaiter().GetResult();
    }

    private sealed class FakeReceiver : ServiceBusReceiver
    {
        public List<string> Actions { get; } = [];

        public Func<Task>? OnComplete { get; set; }

        public override Task CompleteMessageAsync(
            ServiceBusReceivedMessage message,
            CancellationToken cancellationToken = default)
        {
            Actions.Add("complete");
            return OnComplete?.Invoke() ?? Task.CompletedTask;
        }

        public override Task AbandonMessageAsync(
            ServiceBusReceivedMessage message,
            IDictionary<string, object>? propertiesToModify = null,
            CancellationToken cancellationToken = default)
        {
            Actions.Add("abandon");
            return Task.CompletedTask;
        }

        public override Task DeadLetterMessageAsync(
            ServiceBusReceivedMessage message,
            string deadLetterReason,
            string? deadLetterErrorDescription = null,
            CancellationToken cancellationToken = default)
        {
            Actions.Add($"dead-letter {deadLetterReason}");
            return Task.CompletedTask;
        }
    }

    // Finishes every delay immediately while moving its own clock forward.
    private sealed class InstantTimeProvider : TimeProvider
    {
        public List<TimeSpan> Delays { get; } = [];

        public TimeSpan Elapsed { get; private set; }

        public Action? OnDelay { get; set; }

        public override long TimestampFrequency => TimeSpan.TicksPerSecond;

        public override long GetTimestamp() => Elapsed.Ticks;

        public override ITimer CreateTimer(
            TimerCallback callback,
            object? state,
            TimeSpan dueTime,
            TimeSpan period)
        {
            Delays.Add(dueTime);
            Elapsed += dueTime;
            return new InstantTimer(() =>
            {
                OnDelay?.Invoke();
                callback(state);
            });
        }

        private sealed class InstantTimer : ITimer
        {
            public InstantTimer(Action fire) => ThreadPool.QueueUserWorkItem(_ => fire());

            public bool Change(TimeSpan dueTime, TimeSpan period) => true;

            public void Dispose()
            {
            }

            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}
