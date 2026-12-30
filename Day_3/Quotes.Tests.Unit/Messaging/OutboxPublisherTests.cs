using Azure.Messaging.ServiceBus;
using FluentAssertions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using QuotesApi.Abstractions;
using QuotesApi.Messaging;
using QuotesApi.Models;

namespace Quotes.Tests.Unit.Messaging;

public class OutboxPublisherTests
{
    [Fact]
    public async Task PublishDueAsync_SendsStoredEventAndMarksItPublished()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        OutboxMessage? rowDuringSend = null;
        var sender = new FakeServiceBusSender
        {
            OnSend = async (_, _) => rowDuringSend = await database.GetMessageAsync(message.Id)
        };

        var more = await database.CreatePublisher(sender)
            .PublishDueAsync(CancellationToken.None);

        more.Should().BeFalse();
        var sent = sender.Sent.Should().ContainSingle().Subject;
        sent.MessageId.Should().Be(message.MessageId.ToString());
        sent.Subject.Should().Be("QuoteLiked");
        sent.ContentType.Should().Be("application/json");
        sent.Body.ToString().Should().Be(message.Payload);
        rowDuringSend!.PublishedAtUtc.Should().BeNull();

        var stored = await database.GetMessageAsync(message.Id);
        stored.PublishedAtUtc.Should().Be(database.Clock.UtcNow.UtcDateTime);
        stored.AttemptCount.Should().Be(1);
        stored.LastError.Should().BeNull();
    }

    [Fact]
    public async Task PublishDueAsync_WhenAlreadyPublished_DoesNotSendAgain()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        await database.AddMessageAsync();
        var sender = new FakeServiceBusSender();
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);
        database.Clock.Advance(TimeSpan.FromDays(1));

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        sender.Sent.Should().ContainSingle();
    }

    [Fact]
    public async Task PublishDueAsync_WhenSendFails_RetriesLaterWithSameIdentity()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sender = new FakeServiceBusSender
        {
            OnSend = (_, _) => throw new ServiceBusException(
                "unavailable", ServiceBusFailureReason.ServiceCommunicationProblem)
        };

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        var failed = await database.GetMessageAsync(message.Id);
        failed.PublishedAtUtc.Should().BeNull();
        failed.AttemptCount.Should().Be(1);
        failed.LastError.Should().StartWith("ServiceBusException: unavailable");
        failed.NextAttemptAtUtc.Should()
            .BeOnOrAfter(OutboxTestDatabase.Start.UtcDateTime.AddSeconds(4)).And
            .BeOnOrBefore(OutboxTestDatabase.Start.UtcDateTime.AddSeconds(5));

        // Not due yet.
        database.Clock.Advance(TimeSpan.FromSeconds(3));
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);
        sender.Sent.Should().ContainSingle();

        // Due, and the broker has recovered.
        database.Clock.Advance(TimeSpan.FromSeconds(3));
        sender.OnSend = null;
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        sender.Sent.Should().HaveCount(2);
        sender.Sent.Select(sent => sent.MessageId).Distinct()
            .Should().Equal(message.MessageId.ToString());
        sender.Sent.Select(sent => sent.Body.ToString()).Distinct()
            .Should().Equal(message.Payload);
        var published = await database.GetMessageAsync(message.Id);
        published.PublishedAtUtc.Should().NotBeNull();
        published.AttemptCount.Should().Be(2);
        published.LastError.Should().BeNull();
    }

    [Fact]
    public async Task PublishDueAsync_WhenOneRowFails_EndsPassButDoesNotBlockOtherRows()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var bad = await database.AddMessageAsync(quoteId: 1);
        var good = await database.AddMessageAsync(quoteId: 2);
        var sender = new FakeServiceBusSender
        {
            OnSend = (sent, _) => sent.MessageId == bad.MessageId.ToString()
                ? throw new InvalidOperationException("rejected")
                : Task.CompletedTask
        };

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);
        sender.Sent.Should().ContainSingle();

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        (await database.GetMessageAsync(good.Id)).PublishedAtUtc.Should().NotBeNull();
        (await database.GetMessageAsync(bad.Id)).PublishedAtUtc.Should().BeNull();
    }

    [Fact]
    public async Task PublishDueAsync_FullBatch_ReportsThatMoreMayBeWaiting()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        for (var quoteId = 1; quoteId <= OutboxPublisher.BatchSize + 1; quoteId++)
            await database.AddMessageAsync(quoteId);
        var sender = new FakeServiceBusSender();

        (await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None))
            .Should().BeTrue();
        (await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None))
            .Should().BeFalse();

        sender.Sent.Should().HaveCount(OutboxPublisher.BatchSize + 1);
    }

    [Fact]
    public async Task AbandonedClaim_IsLeftAloneUntilItExpires_ThenSent()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sender = new FakeServiceBusSender();

        // A publisher claims the row and then crashes before sending.
        (await database.CreatePublisher(sender).TryClaimAsync(message.Id, CancellationToken.None))
            .Should().NotBeNull();

        database.Clock.Advance(OutboxPublisher.ClaimDuration - TimeSpan.FromSeconds(1));
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);
        (await database.CreatePublisher(sender).TryClaimAsync(message.Id, CancellationToken.None))
            .Should().BeNull();
        sender.Sent.Should().BeEmpty();

        database.Clock.Advance(TimeSpan.FromSeconds(1));
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        sender.Sent.Should().ContainSingle()
            .Which.MessageId.Should().Be(message.MessageId.ToString());

        // The crashed claim counts as an attempt although nothing was sent.
        (await database.GetMessageAsync(message.Id)).AttemptCount.Should().Be(2);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task StalePublisher_CannotChangeRowClaimedByAnotherPublisher(bool staleSendFails)
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        DateTime? newClaim = null;
        var sender = new FakeServiceBusSender
        {
            OnSend = async (_, _) =>
            {
                // The first publisher stalls past its claim and a second takes over.
                database.Clock.Advance(OutboxPublisher.ClaimDuration);
                newClaim = await database.CreatePublisher(new FakeServiceBusSender())
                    .TryClaimAsync(message.Id, CancellationToken.None);

                if (staleSendFails)
                    throw new InvalidOperationException("stale failure");
            }
        };

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        newClaim.Should().NotBeNull();
        var stored = await database.GetMessageAsync(message.Id);
        stored.NextAttemptAtUtc.Should().Be(newClaim!.Value);
        stored.PublishedAtUtc.Should().BeNull();
        stored.LastError.Should().BeNull();
        stored.AttemptCount.Should().Be(2);
    }

    [Fact]
    public async Task StaleFailure_CannotReopenRowPublishedByAnotherPublisher()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var secondSender = new FakeServiceBusSender();
        var staleSender = new FakeServiceBusSender
        {
            OnSend = async (_, _) =>
            {
                database.Clock.Advance(OutboxPublisher.ClaimDuration);
                await database.CreatePublisher(secondSender)
                    .PublishDueAsync(CancellationToken.None);
                throw new InvalidOperationException("stale failure");
            }
        };

        await database.CreatePublisher(staleSender).PublishDueAsync(CancellationToken.None);

        var stored = await database.GetMessageAsync(message.Id);
        stored.PublishedAtUtc.Should().NotBeNull();
        stored.LastError.Should().BeNull();
        secondSender.Sent.Single().MessageId
            .Should().Be(staleSender.Sent.Single().MessageId);
    }

    [Fact]
    public async Task WhenSentRowCannotBeMarked_ItIsSentAgainWithSameIdentity()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sender = new FakeServiceBusSender();
        await database.ExecuteSqlAsync(
            "CREATE TRIGGER RejectPublished BEFORE UPDATE ON OutboxMessages " +
            "WHEN NEW.PublishedAtUtc IS NOT NULL " +
            "BEGIN SELECT RAISE(ABORT, 'database unavailable'); END;");

        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        (await database.GetMessageAsync(message.Id)).PublishedAtUtc.Should().BeNull();

        await database.ExecuteSqlAsync("DROP TRIGGER RejectPublished");
        database.Clock.Advance(OutboxPublisher.ClaimDuration);
        await database.CreatePublisher(sender).PublishDueAsync(CancellationToken.None);

        sender.Sent.Should().HaveCount(2);
        sender.Sent.Select(sent => sent.MessageId).Distinct()
            .Should().Equal(message.MessageId.ToString());
        (await database.GetMessageAsync(message.Id)).PublishedAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task WhenTooLittleOfTheClaimIsLeft_DoesNotStartSending()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sender = new FakeServiceBusSender();
        var clock = Substitute.For<IClock>();
        // Read when listing due rows, when claiming, then just before sending.
        clock.UtcNow.Returns(
            OutboxTestDatabase.Start,
            OutboxTestDatabase.Start,
            OutboxTestDatabase.Start + TimeSpan.FromSeconds(31));
        await using var dbContext = database.CreateDbContext();
        var publisher = new OutboxPublisher(
            dbContext, sender, clock, NullLogger<OutboxPublisher>.Instance);

        await publisher.PublishDueAsync(CancellationToken.None);

        sender.Sent.Should().BeEmpty();
        (await database.GetMessageAsync(message.Id)).AttemptCount.Should().Be(1);
    }

    [Fact]
    public async Task ShutdownDuringSend_LeavesClaimToExpire()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        using var shutdown = new CancellationTokenSource();
        var sender = new FakeServiceBusSender
        {
            OnSend = async (_, token) =>
            {
                shutdown.Cancel();
                await Task.Delay(Timeout.Infinite, token);
            }
        };

        var act = () => database.CreatePublisher(sender).PublishDueAsync(shutdown.Token);

        await act.Should().ThrowAsync<OperationCanceledException>();
        var stored = await database.GetMessageAsync(message.Id);
        stored.PublishedAtUtc.Should().BeNull();
        stored.LastError.Should().BeNull();
        stored.NextAttemptAtUtc.Should().Be(
            (OutboxTestDatabase.Start + OutboxPublisher.ClaimDuration).UtcDateTime);
    }

    [Fact]
    public async Task ShutdownAfterSendSucceeded_StillMarksPublished_AndStopsClaiming()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var first = await database.AddMessageAsync(quoteId: 1);
        var second = await database.AddMessageAsync(quoteId: 2);
        using var shutdown = new CancellationTokenSource();
        var sender = new FakeServiceBusSender
        {
            OnSend = (_, _) =>
            {
                shutdown.Cancel();
                return Task.CompletedTask;
            }
        };

        var act = () => database.CreatePublisher(sender).PublishDueAsync(shutdown.Token);

        await act.Should().ThrowAsync<OperationCanceledException>();
        (await database.GetMessageAsync(first.Id)).PublishedAtUtc.Should().NotBeNull();
        (await database.GetMessageAsync(second.Id)).AttemptCount.Should().Be(0);
    }

    [Fact]
    public async Task RepeatedFailures_KeepRetryingAndAreLoggedAsErrorsFromTenthAttempt()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var logger = Substitute.For<ILogger<OutboxPublisher>>();
        var sender = new FakeServiceBusSender
        {
            OnSend = (_, _) => throw new InvalidOperationException(new string('x', 5000))
        };

        for (var attempt = 1; attempt <= 12; attempt++)
        {
            await database.CreatePublisher(sender, logger)
                .PublishDueAsync(CancellationToken.None);
            database.Clock.Advance(OutboxPublisher.MaxRetryDelay);
        }

        sender.Sent.Should().HaveCount(12);
        var stored = await database.GetMessageAsync(message.Id);
        stored.AttemptCount.Should().Be(12);
        stored.PublishedAtUtc.Should().BeNull();
        stored.LastError.Should().HaveLength(OutboxMessage.MaxLastErrorLength);
        logger.ReceivedCalls()
            .Where(call => call.GetMethodInfo().Name == nameof(ILogger.Log))
            .Select(call => (LogLevel)call.GetArguments()[0]!)
            .Should().Equal(
                Enumerable.Repeat(LogLevel.Warning, 9)
                    .Concat(Enumerable.Repeat(LogLevel.Error, 3)));
    }

    [Theory]
    [InlineData(1, 5)]
    [InlineData(2, 10)]
    [InlineData(6, 160)]
    [InlineData(7, 300)]
    [InlineData(int.MaxValue, 300)]
    public void GetRetryDelay_DoublesUpToFiveMinutes(int attemptCount, double seconds)
    {
        OutboxPublisher.GetRetryDelay(attemptCount, jitter: 0)
            .Should().Be(TimeSpan.FromSeconds(seconds));
        OutboxPublisher.GetRetryDelay(attemptCount, jitter: 1)
            .Should().BeCloseTo(TimeSpan.FromSeconds(seconds * 0.8), TimeSpan.FromMilliseconds(1));
    }

    [Fact]
    public void SendTimeout_LeavesHalfTheClaimAsSafetyMargin()
    {
        (OutboxPublisher.SendTimeout * 2)
            .Should().BeLessThanOrEqualTo(OutboxPublisher.ClaimDuration);
    }
}
