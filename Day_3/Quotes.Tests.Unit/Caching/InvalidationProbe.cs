using FluentAssertions;
using Microsoft.Extensions.Caching.Hybrid;
using Microsoft.Extensions.DependencyInjection;
using NSubstitute;
using QuotesApi.Services;

namespace Quotes.Tests.Unit.Caching;

/// <summary>
/// A real <see cref="QuotePageCacheService"/> over a substituted HybridCache, so
/// write-path tests can see whether invalidation ran and with which token.
/// </summary>
internal sealed class InvalidationProbe
{
    public HybridCache Cache { get; } = Substitute.For<HybridCache>();

    public QuotePageCacheService Service { get; }

    public InvalidationProbe() =>
        Service = new QuotePageCacheService(
            Cache,
            Substitute.For<IServiceScopeFactory>());

    public void FailInvalidation() =>
        Cache.SetAsync(
                Arg.Any<string>(),
                Arg.Any<string>(),
                Arg.Any<HybridCacheEntryOptions?>(),
                Arg.Any<IEnumerable<string>?>(),
                Arg.Any<CancellationToken>())
            .Returns(_ => ValueTask.FromException(
                new InvalidOperationException("Cache unavailable")));

    public void ShouldHaveInvalidatedOnceWithoutRequestToken()
    {
        var call = Cache.ReceivedCalls().Should().ContainSingle().Subject;
        call.GetMethodInfo().Name.Should().Be(nameof(HybridCache.SetAsync));
        call.GetArguments().OfType<CancellationToken>()
            .Should().Equal(CancellationToken.None);
    }

    public void ShouldNotHaveInvalidated() =>
        Cache.ReceivedCalls().Should().BeEmpty();
}
