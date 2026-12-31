using FluentAssertions;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Quotes.Tests.Unit.Caching;
using QuotesApi.Abstractions;
using QuotesApi.Models;
using QuotesApi.Repositories;
using QuotesApi.Services;

namespace Quotes.Tests.Unit.Services;

public class QuoteLikeServiceTests
{
    private const int QuoteId = 12;
    private const int UserId = 34;

    [Fact]
    public async Task LikeAsync_WhenUserHasNotLikedQuote_AddsLikeAndReturnsTrue()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(false);

        var result = await service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        result.Should().BeTrue();
        await repository.Received(1).AddLikeAsync(
            Arg.Is<QuoteLike>(like => like.QuoteId == QuoteId && like.UserId == UserId),
            CancellationToken.None);
    }

    [Fact]
    public async Task LikeAsync_WhenAlreadyLiked_ReturnsFalseWithoutAddingLike()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(true);

        var result = await service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        result.Should().BeFalse();
        await repository.DidNotReceive().AddLikeAsync(
            Arg.Any<QuoteLike>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task LikeAsync_WhenQuoteDoesNotExist_ThrowsWithoutAddingLike()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(false);

        var act = () => service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        await act.Should().ThrowAsync<KeyNotFoundException>();
        await repository.DidNotReceive().AddLikeAsync(
            Arg.Any<QuoteLike>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task LikeAsync_WhenUserDoesNotExist_ThrowsWithoutAddingLike()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(false);

        var act = () => service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        await act.Should().ThrowAsync<UnauthorizedAccessException>();
        await repository.DidNotReceive().AddLikeAsync(
            Arg.Any<QuoteLike>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task LikeAsync_UsesClockTimestampForCreatedLike()
    {
        var (repository, service, clock) = CreateService();
        var expectedTime = new DateTimeOffset(2026, 12, 14, 11, 0, 0, TimeSpan.Zero);
        clock.UtcNow.Returns(expectedTime);
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(false);

        await service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        await repository.Received(1).AddLikeAsync(
            Arg.Is<QuoteLike>(like => like.LikedAt == expectedTime),
            CancellationToken.None);
    }

    [Fact]
    public async Task UnlikeAsync_WhenLikeExists_RemovesLikeAndReturnsTrue()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.RemoveLikeAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(true);

        var result = await service.UnlikeAsync(QuoteId, UserId, CancellationToken.None);

        result.Should().BeTrue();
        await repository.Received(1).RemoveLikeAsync(QuoteId, UserId, CancellationToken.None);
    }

    [Fact]
    public async Task UnlikeAsync_WhenLikeDoesNotExist_ReturnsFalse()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.RemoveLikeAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(false);

        var result = await service.UnlikeAsync(QuoteId, UserId, CancellationToken.None);

        result.Should().BeFalse();
        await repository.Received(1).RemoveLikeAsync(QuoteId, UserId, CancellationToken.None);
    }

    [Fact]
    public async Task UnlikeAsync_WhenQuoteDoesNotExist_ThrowsWithoutRemovingLike()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(false);

        var act = () => service.UnlikeAsync(QuoteId, UserId, CancellationToken.None);

        await act.Should().ThrowAsync<KeyNotFoundException>();
        await repository.DidNotReceive().RemoveLikeAsync(
            Arg.Any<int>(),
            Arg.Any<int>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task UnlikeAsync_WhenUserDoesNotExist_ThrowsWithoutRemovingLike()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(false);

        var act = () => service.UnlikeAsync(QuoteId, UserId, CancellationToken.None);

        await act.Should().ThrowAsync<UnauthorizedAccessException>();
        await repository.DidNotReceive().RemoveLikeAsync(
            Arg.Any<int>(),
            Arg.Any<int>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task GetStatusAsync_WhenUserLikedQuote_ReturnsCountAndLikedStatus()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.GetLikeCountAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(7);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(true);

        var status = await service.GetStatusAsync(QuoteId, UserId, CancellationToken.None);

        status.Should().Be(new QuoteLikeStatus(7, true));
    }

    [Fact]
    public async Task GetStatusAsync_WhenUserHasNotLikedQuote_ReturnsCountAndNotLikedStatus()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.GetLikeCountAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(3);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(false);

        var status = await service.GetStatusAsync(QuoteId, UserId, CancellationToken.None);

        status.Should().Be(new QuoteLikeStatus(3, false));
    }

    [Fact]
    public async Task GetStatusAsync_WhenQuoteDoesNotExist_ReturnsNull()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(false);

        var status = await service.GetStatusAsync(QuoteId, UserId, CancellationToken.None);

        status.Should().BeNull();
    }

    [Fact]
    public async Task GetStatusAsync_WhenUserDoesNotExist_ThrowsUnauthorizedAccessException()
    {
        var (repository, service, _) = CreateService();
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(false);

        var act = () => service.GetStatusAsync(QuoteId, UserId, CancellationToken.None);

        await act.Should().ThrowAsync<UnauthorizedAccessException>();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SuccessfulWrite_InvalidatesOnceWithoutRequestToken(bool like)
    {
        var probe = new InvalidationProbe();
        var (repository, service) = CreateWritableService(probe);
        using var request = new CancellationTokenSource();

        (await WriteAsync(service, like, request.Token)).Should().BeTrue();

        if (like)
            await repository.Received(1).AddLikeAsync(Arg.Any<QuoteLike>(), request.Token);
        else
            await repository.Received(1).RemoveLikeAsync(QuoteId, UserId, request.Token);
        probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SuccessfulWrite_WhenInvalidationFails_StillReturnsTrue(bool like)
    {
        var probe = new InvalidationProbe();
        probe.FailInvalidation();
        var (_, service) = CreateWritableService(probe);

        (await WriteAsync(service, like, CancellationToken.None)).Should().BeTrue();

        probe.ShouldHaveInvalidatedOnceWithoutRequestToken();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WriteThatChangesNothing_DoesNotInvalidate(bool like)
    {
        var probe = new InvalidationProbe();
        var (repository, service) = CreateWritableService(probe);
        repository.LikeExistsAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.RemoveLikeAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(false);

        (await WriteAsync(service, like, CancellationToken.None)).Should().BeFalse();

        probe.ShouldNotHaveInvalidated();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task FailedSave_PropagatesAndDoesNotInvalidate(bool like)
    {
        var probe = new InvalidationProbe();
        var (repository, service) = CreateWritableService(probe);
        var failure = new DbUpdateException("Save failed");
        repository.AddLikeAsync(Arg.Any<QuoteLike>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException(failure));
        repository.RemoveLikeAsync(QuoteId, UserId, Arg.Any<CancellationToken>())
            .Returns(Task.FromException<bool>(failure));

        var act = () => WriteAsync(service, like, CancellationToken.None);

        await act.Should().ThrowAsync<DbUpdateException>().WithMessage("Save failed");
        probe.ShouldNotHaveInvalidated();
    }

    [Fact]
    public async Task LikeAsync_WhenConcurrentRequestInsertedSameLike_ReturnsFalseWithoutInvalidating()
    {
        const int sqliteConstraint = 19;
        const int sqliteConstraintUnique = 2067;
        var probe = new InvalidationProbe();
        var (repository, service) = CreateWritableService(probe);
        repository.AddLikeAsync(Arg.Any<QuoteLike>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException(new DbUpdateException(
                "Duplicate",
                new SqliteException("Duplicate", sqliteConstraint, sqliteConstraintUnique))));

        var result = await service.LikeAsync(QuoteId, UserId, CancellationToken.None);

        // The request that did insert the row performs the invalidation.
        result.Should().BeFalse();
        probe.ShouldNotHaveInvalidated();
    }

    private static Task<bool> WriteAsync(
        QuoteLikeService service, bool like, CancellationToken token) =>
        like
            ? service.LikeAsync(QuoteId, UserId, token)
            : service.UnlikeAsync(QuoteId, UserId, token);

    private static (IQuoteLikeRepository Repository, QuoteLikeService Service)
        CreateWritableService(InvalidationProbe probe)
    {
        var (repository, service, _) = CreateService(probe);
        repository.UserExistsAsync(UserId, Arg.Any<CancellationToken>()).Returns(true);
        repository.QuoteExistsAsync(QuoteId, Arg.Any<CancellationToken>()).Returns(true);
        repository.RemoveLikeAsync(QuoteId, UserId, Arg.Any<CancellationToken>()).Returns(true);
        return (repository, service);
    }

    private static (IQuoteLikeRepository Repository, QuoteLikeService Service, IClock Clock)
        CreateService(InvalidationProbe? probe = null)
    {
        var repository = Substitute.For<IQuoteLikeRepository>();
        var clock = Substitute.For<IClock>();
        var service = new QuoteLikeService(
            repository,
            clock,
            (probe ?? new InvalidationProbe()).Service,
            NullLogger<QuoteLikeService>.Instance);
        return (repository, service, clock);
    }
}
