using System.Collections.Concurrent;
using FluentAssertions;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Hybrid;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Internal;
using NSubstitute;
using QuotesApi.Caching;
using QuotesApi.Repositories;
using QuotesApi.Services;

namespace Quotes.Tests.Unit.Services;

/// <summary>
/// Uses the real HybridCache. Time is controlled by a fake clock, and the tests that
/// need a second-level cache use an in-memory stand-in, so Redis is never required.
/// </summary>
public class QuotePageCacheServiceTests
{
    private const int Callers = 5;
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    // ---------- Basic caching ----------

    [Fact]
    public async Task GetPageAsync_FirstRequest_LoadsExpectedPageFromRepository()
    {
        using var host = new CacheHost();

        var result = await host.GetAsync(2, 20);

        result.Should().BeEquivalentTo(CreatePage(2, 20, load: 1));
        await host.Repository.Received(1).GetPublicPageAsync(2, 20, Arg.Any<CancellationToken>());
        host.Loads.Should().Be(1);
    }

    [Fact]
    public async Task GetPageAsync_SamePageAndSize_ReturnsCachedData()
    {
        using var host = new CacheHost();
        var first = await host.GetAsync(1, 20);

        var second = await host.GetAsync(1, 20);

        second.Should().BeEquivalentTo(first);
        host.Loads.Should().Be(1);
    }

    [Theory]
    [InlineData(2, 20)] // different page
    [InlineData(1, 50)] // different size
    public async Task GetPageAsync_DifferentPageOrSize_UsesSeparateEntry(int page, int size)
    {
        using var host = new CacheHost();
        await host.GetAsync(1, 20);
        await host.GetAsync(page, size);
        host.Loads.Should().Be(2);

        // Both entries now exist side by side and hold their own data.
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 1));
        (await host.GetAsync(page, size)).Should().BeEquivalentTo(CreatePage(page, size, load: 2));
        host.Loads.Should().Be(2);
    }

    [Fact]
    public async Task GetPageAsync_PageAndSizeWithSameDigits_DoNotShareAnEntry()
    {
        using var host = new CacheHost();

        await host.GetAsync(1, 11);
        var second = await host.GetAsync(11, 1);

        second.Page.Should().Be(11);
        host.Loads.Should().Be(2);
    }

    [Fact]
    public async Task GetPageAsync_EmptyPage_IsCached()
    {
        using var host = new CacheHost();
        host.Respond((page, size, _) =>
            Task.FromResult(new CachedQuotePage([], page, size, 0)));

        await host.GetAsync(1, 20);
        var second = await host.GetAsync(1, 20);

        second.Items.Should().BeEmpty();
        host.Loads.Should().Be(1);
    }

    // ---------- Stampede protection ----------

    [Theory]
    [InlineData(true)]  // only the page is cold
    [InlineData(false)] // the version key is cold too
    public async Task GetPageAsync_ConcurrentRequestsForColdPage_LoadOnce(bool versionIsWarm)
    {
        using var host = new CacheHost();
        if (versionIsWarm)
            await host.GetAsync(99, 20);
        var loadsBefore = host.Loads;

        var results = await RunConcurrentlyAsync(host, page: 2, expectedLoads: 1);

        (host.Loads - loadsBefore).Should().Be(1);
        results.Should().HaveCount(Callers)
            .And.AllSatisfy(result => result.Should().BeEquivalentTo(results[0]));
    }

    [Fact]
    public async Task GetPageAsync_ConcurrentRequestsForBypassedPage_LoadOncePerRequest()
    {
        // Control for the test above: the same harness without HybridCache produces five
        // simultaneous loads, so a single load is caused by stampede protection.
        using var host = new CacheHost();

        await RunConcurrentlyAsync(host, page: 101, expectedLoads: Callers);

        host.Loads.Should().Be(Callers);
    }

    // ---------- Invalidation ----------

    [Fact]
    public async Task InvalidateAsync_EveryCachedPage_LoadsFreshDataNextTime()
    {
        using var host = new CacheHost();
        (int Page, int Size)[] keys = [(1, 20), (2, 20), (1, 50)];
        foreach (var (page, size) in keys)
            await host.GetAsync(page, size);
        host.Loads.Should().Be(3);

        await host.Service.InvalidateAsync(CancellationToken.None);

        for (var i = 0; i < keys.Length; i++)
        {
            var (page, size) = keys[i];
            var fresh = CreatePage(page, size, load: 4 + i);
            (await host.GetAsync(page, size)).Should().BeEquivalentTo(fresh);
            // The fresh page is cached again under the new version.
            (await host.GetAsync(page, size)).Should().BeEquivalentTo(fresh);
        }

        host.Loads.Should().Be(6);
    }

    [Fact]
    public async Task InvalidateAsync_BeforeAnythingIsCached_DoesNotBreakCaching()
    {
        using var host = new CacheHost();

        await host.Service.InvalidateAsync(CancellationToken.None);
        await host.GetAsync(1, 20);
        await host.GetAsync(1, 20);

        host.Loads.Should().Be(1);
    }

    [Fact]
    public async Task InvalidateAsync_WhileLoadIsInFlight_StaleResultIsNotServedAfterwards()
    {
        using var host = new CacheHost();
        var staleLoad = NewSignal<CachedQuotePage>();
        host.Respond((_, _, _) => staleLoad.Task);
        var inFlight = host.GetAsync(1, 20);
        await host.WaitForLoadsAsync(1);

        await host.Service.InvalidateAsync(CancellationToken.None);
        staleLoad.SetResult(CreatePage(1, 20, load: 1));
        await inFlight.WaitAsync(Timeout);
        host.RespondNormally();

        var next = await host.GetAsync(1, 20);

        next.Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
    }

    // ---------- Cache bypass ----------

    [Fact]
    public async Task GetPageAsync_Page101_CallsRepositoryEveryTimeWithCallersToken()
    {
        using var host = new CacheHost();
        using var request = new CancellationTokenSource();

        await host.GetAsync(101, 20, request.Token);
        var second = await host.GetAsync(101, 20, request.Token);

        second.Should().BeEquivalentTo(CreatePage(101, 20, load: 2));
        await host.Repository.Received(2).GetPublicPageAsync(101, 20, request.Token);
    }

    [Fact]
    public async Task GetPageAsync_Page101_NeverTouchesHybridCache()
    {
        using var host = new CacheHost();
        var cache = Substitute.For<HybridCache>();
        var service = new QuotePageCacheService(cache, host.ScopeFactory);

        await service.GetPageAsync(101, 20, CancellationToken.None);

        cache.ReceivedCalls().Should().BeEmpty();
        host.Loads.Should().Be(1);
    }

    [Fact]
    public async Task GetPageAsync_Page100_IsTheLastCachedPage()
    {
        using var host = new CacheHost();

        await host.GetAsync(100, 20);
        await host.GetAsync(100, 20);

        host.Loads.Should().Be(1);
    }

    // ---------- Failure and cancellation ----------

    [Theory]
    [InlineData(1)]
    [InlineData(101)]
    public async Task GetPageAsync_RepositoryFails_PropagatesAndIsNotCached(int page)
    {
        using var host = new CacheHost();
        host.Respond((_, _, _) => Task.FromException<CachedQuotePage>(
            new InvalidOperationException("Database unavailable")));

        var act = () => host.GetAsync(page, 20);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("Database unavailable");
        host.RespondNormally();
        (await host.GetAsync(page, 20)).Should().BeEquivalentTo(CreatePage(page, 20, load: 2));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(101)]
    public async Task GetPageAsync_CancelledDuringLoad_CancelsRepositoryAndIsNotCached(int page)
    {
        using var host = new CacheHost();
        using var request = new CancellationTokenSource();
        var repositoryCancelled = NewSignal<bool>();
        host.Respond(async (_, _, token) =>
        {
            try
            {
                await Task.Delay(System.Threading.Timeout.Infinite, token);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested)
            {
                repositoryCancelled.TrySetResult(true);
                throw;
            }

            throw new InvalidOperationException("Unreachable");
        });
        var pending = host.GetAsync(page, 20, request.Token);
        await host.WaitForLoadsAsync(1);

        await request.CancelAsync();

        var act = () => pending.WaitAsync(Timeout);
        await act.Should().ThrowAsync<OperationCanceledException>();
        (await repositoryCancelled.Task.WaitAsync(Timeout)).Should().BeTrue();
        host.RespondNormally();
        (await host.GetAsync(page, 20)).Should().BeEquivalentTo(CreatePage(page, 20, load: 2));
    }

    [Fact]
    public async Task GetPageAsync_AlreadyCancelled_DoesNotCallRepository()
    {
        using var host = new CacheHost();

        var act = () => host.GetAsync(1, 20, new CancellationToken(canceled: true));

        await act.Should().ThrowAsync<OperationCanceledException>();
        host.Loads.Should().Be(0);
    }

    [Fact]
    public async Task GetPageAsync_OneOfTwoWaitingCallersCancels_OtherStillGetsThePage()
    {
        using var host = new CacheHost();
        using var firstRequest = new CancellationTokenSource();
        using var secondRequest = new CancellationTokenSource();
        await host.GetAsync(99, 20); // Warm version: both calls below join synchronously.
        var load = NewSignal<CachedQuotePage>();
        host.Respond((_, _, token) => load.Task.WaitAsync(token));
        var first = host.GetAsync(1, 20, firstRequest.Token);
        var second = host.GetAsync(1, 20, secondRequest.Token);
        await host.WaitForLoadsAsync(2);

        await firstRequest.CancelAsync();
        var act = () => first.WaitAsync(Timeout);
        await act.Should().ThrowAsync<OperationCanceledException>();
        load.SetResult(CreatePage(1, 20, load: 2));

        (await second.WaitAsync(Timeout)).Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
        host.Loads.Should().Be(2);
    }

    // ---------- Expiry and the second-level (Redis) cache ----------

    [Fact]
    public async Task WithSecondLevelCache_PageSurvivesLocalExpiry_ButNotItsFiveMinuteLifetime()
    {
        var clock = new FakeCacheClock();
        using var host = new CacheHost(clock, new FakeDistributedCache());
        await host.GetAsync(1, 20);

        clock.Advance(TimeSpan.FromSeconds(31)); // Past both local lifetimes.
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 1));

        clock.Advance(TimeSpan.FromMinutes(5));
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
    }

    [Fact]
    public async Task WithSecondLevelCache_OtherInstanceSeesInvalidationAfterTwoSeconds()
    {
        var clock = new FakeCacheClock();
        var shared = new FakeDistributedCache();
        using var writer = new CacheHost(clock, shared);
        using var reader = new CacheHost(clock, shared);
        await writer.GetAsync(1, 20);
        await reader.GetAsync(1, 20);
        reader.Loads.Should().Be(0, "the page came from the shared cache");

        await writer.Service.InvalidateAsync(CancellationToken.None);

        // The reader keeps its local copy of the old version for up to two seconds.
        await reader.GetAsync(1, 20);
        reader.Loads.Should().Be(0);

        clock.Advance(TimeSpan.FromSeconds(3));
        await reader.GetAsync(1, 20);
        reader.Loads.Should().Be(1);
    }

    [Fact]
    public async Task WithoutSecondLevelCache_PageIsReusedForItsThirtySecondLocalLifetime()
    {
        var clock = new FakeCacheClock();
        using var host = new CacheHost(clock);
        await host.GetAsync(1, 20);

        clock.Advance(TimeSpan.FromSeconds(3));
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 1));
        clock.Advance(TimeSpan.FromSeconds(26)); // 29 seconds after the load.
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 1));

        clock.Advance(TimeSpan.FromSeconds(2)); // 31 seconds: the page itself has expired.
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
    }

    [Fact]
    public async Task WithoutSecondLevelCache_PageLoadedLongAfterTheVersion_IsStillReused()
    {
        // A version lifetime only slightly above 30 seconds would expire under this page.
        var clock = new FakeCacheClock();
        using var host = new CacheHost(clock);
        await host.GetAsync(1, 20); // Creates the version.

        clock.Advance(TimeSpan.FromSeconds(25));
        await host.GetAsync(2, 20);
        clock.Advance(TimeSpan.FromSeconds(29));
        await host.GetAsync(2, 20);

        host.Loads.Should().Be(2);
    }

    [Fact]
    public async Task WithoutSecondLevelCache_InvalidationStillLoadsFreshDataImmediately()
    {
        var clock = new FakeCacheClock();
        using var host = new CacheHost(clock);
        await host.GetAsync(1, 20);
        clock.Advance(TimeSpan.FromSeconds(3));

        await host.Service.InvalidateAsync(CancellationToken.None);

        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
        // The version written by the invalidation must be long-lived as well.
        clock.Advance(TimeSpan.FromSeconds(29));
        (await host.GetAsync(1, 20)).Should().BeEquivalentTo(CreatePage(1, 20, load: 2));
    }

    /// <summary>
    /// Documents a known limitation, not a desired behaviour. HybridCache swallows
    /// second-level write failures, so InvalidateAsync reports success, callers log
    /// nothing, and the old version (with its stale pages) returns after two seconds.
    /// </summary>
    [Fact]
    public async Task KnownLimitation_WhenSecondLevelWriteFails_StalePageComesBackSilently()
    {
        var clock = new FakeCacheClock();
        var shared = new FakeDistributedCache();
        using var host = new CacheHost(clock, shared);
        await host.GetAsync(1, 20);

        shared.FailWrites = true;
        var invalidate = async () => await host.Service.InvalidateAsync(CancellationToken.None);
        await invalidate.Should().NotThrowAsync();
        shared.FailedWrites.Should().Be(1);
        shared.FailWrites = false;

        clock.Advance(TimeSpan.FromSeconds(3));
        var result = await host.GetAsync(1, 20);

        result.Should().BeEquivalentTo(CreatePage(1, 20, load: 1));
        host.Loads.Should().Be(1);
    }

    // ---------- Helpers ----------

    /// <summary>
    /// Starts all callers together on their own threads and holds the repository until
    /// every caller has a request in progress, so none can simply hit a filled cache.
    /// </summary>
    private static async Task<CachedQuotePage[]> RunConcurrentlyAsync(
        CacheHost host, int page, int expectedLoads)
    {
        var release = NewSignal<bool>();
        host.Respond(async (requestedPage, size, _) =>
        {
            await release.Task;
            return CreatePage(requestedPage, size, load: 1);
        });

        var loadsBefore = host.Loads;
        using var start = new Barrier(Callers);
        var allInProgress = NewSignal<bool>();
        var inProgress = 0;

        var callers = Enumerable.Range(0, Callers)
            .Select(_ => Task.Factory.StartNew(
                async () =>
                {
                    start.SignalAndWait(Timeout).Should().BeTrue();
                    var request = host.GetAsync(page, 20);
                    request.IsCompleted.Should().BeFalse("the repository is still blocked");
                    if (Interlocked.Increment(ref inProgress) == Callers)
                        allInProgress.SetResult(true);
                    return await request;
                },
                CancellationToken.None,
                TaskCreationOptions.LongRunning,
                TaskScheduler.Default).Unwrap())
            .ToArray();

        try
        {
            await allInProgress.Task.WaitAsync(Timeout);
            await host.WaitForLoadsAsync(loadsBefore + expectedLoads);
        }
        finally
        {
            release.SetResult(true);
        }

        return await Task.WhenAll(callers).WaitAsync(Timeout);
    }

    private static TaskCompletionSource<T> NewSignal<T>() =>
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    // The load number is part of the data, so stale and fresh pages are distinguishable.
    private static CachedQuotePage CreatePage(int page, int size, int load) =>
        new([new CachedQuote(page, $"Author {page}", $"Load {load}", load)], page, size, 500);

    private sealed class CacheHost : IDisposable
    {
        private readonly ServiceProvider _provider;
        private readonly SemaphoreSlim _loadStarted = new(0);
        private Func<int, int, CancellationToken, Task<CachedQuotePage>>? _respond;
        private int _loads;
        private int _observedLoads;

        public CacheHost(FakeCacheClock? clock = null, IDistributedCache? secondLevel = null)
        {
            Repository.GetPublicPageAsync(
                    Arg.Any<int>(), Arg.Any<int>(), Arg.Any<CancellationToken>())
                .Returns(call =>
                {
                    var load = Interlocked.Increment(ref _loads);
                    _loadStarted.Release();
                    var (page, size) = (call.ArgAt<int>(0), call.ArgAt<int>(1));
                    return _respond?.Invoke(page, size, call.ArgAt<CancellationToken>(2))
                        ?? Task.FromResult(CreatePage(page, size, load));
                });

            var services = new ServiceCollection();
            if (clock is not null)
            {
                services.AddSingleton<TimeProvider>(clock);
                services.AddMemoryCache(options => options.Clock = clock);
            }

            if (secondLevel is not null)
                services.AddSingleton<IDistributedCache>(secondLevel);

            services.AddHybridCache();
            services.AddScoped(_ => Repository);
            services.AddScoped<QuotePageCacheService>();
            _provider = services.BuildServiceProvider(validateScopes: true);
        }

        public IQuoteRepository Repository { get; } = Substitute.For<IQuoteRepository>();

        public int Loads => Volatile.Read(ref _loads);

        public IServiceScopeFactory ScopeFactory =>
            _provider.GetRequiredService<IServiceScopeFactory>();

        // Resolved from a new scope each time, like a request, so the container
        // decides whether the service sees a second-level cache.
        public QuotePageCacheService Service
        {
            get
            {
                using var scope = _provider.CreateScope();
                return scope.ServiceProvider.GetRequiredService<QuotePageCacheService>();
            }
        }

        public void Respond(Func<int, int, CancellationToken, Task<CachedQuotePage>> respond) =>
            _respond = respond;

        public void RespondNormally() => _respond = null;

        public Task<CachedQuotePage> GetAsync(
            int page, int size, CancellationToken cancellationToken = default) =>
            Service.GetPageAsync(page, size, cancellationToken).AsTask();

        public async Task WaitForLoadsAsync(int total)
        {
            for (; _observedLoads < total; _observedLoads++)
                (await _loadStarted.WaitAsync(Timeout)).Should().BeTrue("a load should start");
        }

        public void Dispose()
        {
            _provider.Dispose();
            _loadStarted.Dispose();
        }
    }

    // HybridCache reads TimeProvider; the MemoryCache beneath it reads ISystemClock.
    private sealed class FakeCacheClock : TimeProvider, ISystemClock
    {
        public DateTimeOffset UtcNow { get; private set; } =
            new(2026, 12, 31, 12, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => UtcNow;

        public void Advance(TimeSpan by) => UtcNow += by;
    }

    // HybridCache ignores MemoryDistributedCache as a second level, so a custom one is needed.
    // Expiry is left to HybridCache, which stores it in the payload.
    private sealed class FakeDistributedCache : IDistributedCache
    {
        private readonly ConcurrentDictionary<string, byte[]> _entries = new();

        public bool FailWrites { get; set; }

        public int FailedWrites { get; private set; }

        public byte[]? Get(string key) => _entries.GetValueOrDefault(key);

        public Task<byte[]?> GetAsync(string key, CancellationToken token = default) =>
            Task.FromResult(Get(key));

        public void Set(string key, byte[] value, DistributedCacheEntryOptions options)
        {
            if (FailWrites)
            {
                FailedWrites++;
                throw new InvalidOperationException("Distributed cache unavailable");
            }

            _entries[key] = value;
        }

        public Task SetAsync(
            string key,
            byte[] value,
            DistributedCacheEntryOptions options,
            CancellationToken token = default)
        {
            Set(key, value, options);
            return Task.CompletedTask;
        }

        public void Refresh(string key) { }

        public Task RefreshAsync(string key, CancellationToken token = default) =>
            Task.CompletedTask;

        public void Remove(string key) => _entries.TryRemove(key, out _);

        public Task RemoveAsync(string key, CancellationToken token = default)
        {
            Remove(key);
            return Task.CompletedTask;
        }
    }
}
