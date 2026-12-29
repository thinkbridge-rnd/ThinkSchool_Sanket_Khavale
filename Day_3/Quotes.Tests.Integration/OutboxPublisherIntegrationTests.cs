using System.Collections.Concurrent;
using Azure.Messaging.ServiceBus;
using FluentAssertions;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using QuotesApi.Abstractions;
using QuotesApi.Data;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Integration;

// Every test uses a fake sender. Nothing here contacts Azure.
[Collection("SQL Server integration tests")]
public sealed class OutboxPublisherIntegrationTests
{
    private readonly SqlServerFixture _fixture;

    public OutboxPublisherIntegrationTests(SqlServerFixture fixture)
    {
        _fixture = fixture;
    }

    [Fact]
    public void Application_ByDefault_DoesNotRegisterServiceBusOrPublisher()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        using var scope = app.Services.CreateScope();

        scope.ServiceProvider.GetService<ServiceBusClient>().Should().BeNull();
        scope.ServiceProvider.GetService<ServiceBusSender>().Should().BeNull();
        scope.ServiceProvider.GetService<OutboxPublisher>().Should().BeNull();
        app.Services.GetServices<IHostedService>()
            .Should().NotContain(service => service is OutboxPublisherWorker);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TwoPublishers_RacingForSameDueRow_SendItOnce(bool readCommittedSnapshot)
    {
        const int rounds = 15;
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);

        for (var round = 1; round <= rounds; round++)
        {
            var message = await AddMessageAsync(app, quoteId: round);
            var sender = new RecordingSender();

            // Holds each publisher after it has listed the row as due and
            // immediately before it sends its claim, then releases both.
            using var bothReadyToClaim = new Barrier(2);

            await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Task.Factory.StartNew(
                async () =>
                {
                    await using var scope = app.Services.CreateAsyncScope();
                    var clock = new PauseBeforeClaimClock(app.Clock.UtcNow, bothReadyToClaim);
                    await CreatePublisher(scope, sender, clock)
                        .PublishDueAsync(CancellationToken.None);
                },
                TaskCreationOptions.LongRunning).Unwrap()));

            sender.MessageIds.Should().Equal(message.MessageId.ToString());
            var stored = await GetMessageAsync(app, message.Id);
            stored.AttemptCount.Should().Be(1);
            stored.PublishedAtUtc.Should().NotBeNull();
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Claim_WaitingForAnotherClaimToCommit_ThenUpdatesNothing(
        bool readCommittedSnapshot)
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);
        var message = await AddMessageAsync(app, quoteId: 1);

        await using var firstScope = app.Services.CreateAsyncScope();
        await using var secondScope = app.Services.CreateAsyncScope();
        var firstDb = firstScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var first = CreatePublisher(firstScope, new RecordingSender(), app.Clock);
        var second = CreatePublisher(secondScope, new RecordingSender(), app.Clock);

        await using var transaction = await firstDb.Database.BeginTransactionAsync();
        (await first.TryClaimAsync(message.Id, CancellationToken.None)).Should().NotBeNull();

        var secondClaim = second.TryClaimAsync(message.Id, CancellationToken.None);
        await Task.Delay(TimeSpan.FromSeconds(1));
        secondClaim.IsCompleted.Should().BeFalse("the first claim still holds the row lock");

        await transaction.CommitAsync();

        (await secondClaim.WaitAsync(TimeSpan.FromSeconds(20))).Should().BeNull();
        (await GetMessageAsync(app, message.Id)).AttemptCount.Should().Be(1);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TwoPublishers_DrainBacklog_SendingEachRowOnce(bool readCommittedSnapshot)
    {
        const int rows = 50;
        using var app = IntegrationTestApplication.Start(_fixture);
        await SetReadCommittedSnapshotAsync(app, readCommittedSnapshot);
        var expected = new List<string>();
        for (var quoteId = 1; quoteId <= rows; quoteId++)
            expected.Add((await AddMessageAsync(app, quoteId)).MessageId.ToString());
        var sender = new RecordingSender();

        await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            bool more;
            do
            {
                await using var scope = app.Services.CreateAsyncScope();
                more = await CreatePublisher(scope, sender, app.Clock)
                    .PublishDueAsync(CancellationToken.None);
            }
            while (more);
        })));

        sender.MessageIds.Should().BeEquivalentTo(expected);
        await using var checkScope = app.Services.CreateAsyncScope();
        var dbContext = checkScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        (await dbContext.OutboxMessages.CountAsync(message =>
                message.PublishedAtUtc != null && message.AttemptCount == 1))
            .Should().Be(rows);
    }

    [Fact]
    public async Task StalePublisher_CannotChangeRowAfterAnotherClaim()
    {
        using var app = IntegrationTestApplication.Start(_fixture);
        var message = await AddMessageAsync(app, quoteId: 1);
        DateTime? newClaim = null;
        var staleSender = new RecordingSender
        {
            OnSend = async () =>
            {
                app.Clock.UtcNow += OutboxPublisher.ClaimDuration;
                await using var otherScope = app.Services.CreateAsyncScope();
                newClaim = await CreatePublisher(otherScope, new RecordingSender(), app.Clock)
                    .TryClaimAsync(message.Id, CancellationToken.None);
            }
        };
        await using var scope = app.Services.CreateAsyncScope();

        await CreatePublisher(scope, staleSender, app.Clock)
            .PublishDueAsync(CancellationToken.None);

        newClaim.Should().NotBeNull();
        var stored = await GetMessageAsync(app, message.Id);
        stored.PublishedAtUtc.Should().BeNull();
        stored.NextAttemptAtUtc.Should().Be(newClaim!.Value);
    }

    private static OutboxPublisher CreatePublisher(
        AsyncServiceScope scope,
        ServiceBusSender sender,
        IClock clock) =>
        new(
            scope.ServiceProvider.GetRequiredService<ApplicationDbContext>(),
            sender,
            clock,
            NullLogger<OutboxPublisher>.Instance);

    private static async Task<OutboxMessage> AddMessageAsync(
        IntegrationTestApplication app,
        int quoteId)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var message = OutboxMessage.ForQuoteLiked(
            new QuoteLike(quoteId, 7, app.Clock.UtcNow));
        dbContext.OutboxMessages.Add(message);
        await dbContext.SaveChangesAsync();
        return message;
    }

    private static async Task<OutboxMessage> GetMessageAsync(
        IntegrationTestApplication app,
        long id)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await dbContext.OutboxMessages.SingleAsync(message => message.Id == id);
    }

    private static async Task SetReadCommittedSnapshotAsync(
        IntegrationTestApplication app,
        bool enabled)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

        // Only ever change a throwaway test database.
        dbContext.Database.GetDbConnection().Database
            .Should().StartWith("QuotesIntegration_");

        await dbContext.Database.ExecuteSqlRawAsync(enabled
            ? "ALTER DATABASE CURRENT SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE"
            : "ALTER DATABASE CURRENT SET READ_COMMITTED_SNAPSHOT OFF WITH ROLLBACK IMMEDIATE");

        // Changing the option closes the database's other pooled connections.
        SqlConnection.ClearAllPools();

        var actual = await dbContext.Database
            .SqlQueryRaw<bool>(
                "SELECT is_read_committed_snapshot_on AS Value FROM sys.databases WHERE database_id = DB_ID()")
            .SingleAsync();
        actual.Should().Be(enabled);
    }

    private sealed class PauseBeforeClaimClock(DateTimeOffset now, Barrier barrier) : IClock
    {
        private int _reads;

        public DateTimeOffset UtcNow
        {
            get
            {
                // First read: listing due rows. Second read: claiming the row.
                if (++_reads == 2 && !barrier.SignalAndWait(TimeSpan.FromSeconds(30)))
                    throw new TimeoutException("Both publishers did not reach the claim.");

                return now;
            }
        }
    }

    private sealed class RecordingSender : ServiceBusSender
    {
        private readonly ConcurrentQueue<string> _messageIds = new();

        public IReadOnlyCollection<string> MessageIds => _messageIds;

        public Func<Task>? OnSend { get; init; }

        public override async Task SendMessageAsync(
            ServiceBusMessage message,
            CancellationToken cancellationToken = default)
        {
            _messageIds.Enqueue(message.MessageId);

            if (OnSend is not null)
                await OnSend();
        }
    }
}
