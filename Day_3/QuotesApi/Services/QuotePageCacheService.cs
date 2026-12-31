using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Hybrid;
using QuotesApi.Caching;
using QuotesApi.Repositories;

namespace QuotesApi.Services;

public sealed class QuotePageCacheService(
    HybridCache cache,
    IServiceScopeFactory scopeFactory,
    IDistributedCache? distributedCache = null)
{
    private const string VersionKey = "quotes:list:version";

    private static readonly HybridCacheEntryOptions PageOptions = new()
    {
        Expiration = TimeSpan.FromMinutes(5),
        LocalCacheExpiration = TimeSpan.FromSeconds(30)
    };

    // With Redis, re-read the shared version often so that invalidation by
    // another instance becomes visible within two seconds.
    private static readonly HybridCacheEntryOptions SharedVersionOptions = new()
    {
        Expiration = TimeSpan.FromDays(1),
        LocalCacheExpiration = TimeSpan.FromSeconds(2)
    };

    // Without Redis, the local copy is the only copy. Losing it orphans every
    // cached page, so it must outlive them.
    private static readonly HybridCacheEntryOptions LocalOnlyVersionOptions = new()
    {
        Expiration = TimeSpan.FromDays(1),
        LocalCacheExpiration = TimeSpan.FromDays(1)
    };

    // Program.cs registers IDistributedCache only when Redis is configured.
    private readonly HybridCacheEntryOptions _versionOptions =
        distributedCache is null ? LocalOnlyVersionOptions : SharedVersionOptions;

    public async ValueTask<CachedQuotePage> GetPageAsync(
        int page,
        int size,
        CancellationToken cancellationToken)
    {
        if (page > 100)
        {
            await using var scope = scopeFactory.CreateAsyncScope();

            var repository = scope.ServiceProvider
                .GetRequiredService<IQuoteRepository>();

            return await repository.GetPublicPageAsync(
                page,
                size,
                cancellationToken);
        }

        var version = await cache.GetOrCreateAsync<string>(
            VersionKey,
            _ => ValueTask.FromResult(Guid.NewGuid().ToString("N")),
            _versionOptions,
            cancellationToken: cancellationToken);

        var cacheKey = $"quotes:list:{version}:p{page}:s{size}";

        return await cache.GetOrCreateAsync<CachedQuotePage>(
            cacheKey,
            async token =>
            {
                await using var scope = scopeFactory.CreateAsyncScope();

                var repository = scope.ServiceProvider
                    .GetRequiredService<IQuoteRepository>();

                return await repository.GetPublicPageAsync(
                    page,
                    size,
                    token);
            },
            PageOptions,
            cancellationToken: cancellationToken);
    }

    public async ValueTask InvalidateAsync(
        CancellationToken cancellationToken)
    {
        var newVersion = Guid.NewGuid().ToString("N");

        await cache.SetAsync(
            VersionKey,
            newVersion,
            _versionOptions,
            cancellationToken: cancellationToken);
    }
}