
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using QuotesApi.BackgroundJobs;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class CollectionExportWorkerTests
{
    [Fact]
    public async Task ExecuteAsync_QueuedJob_CompletesExport()
    {
        var queue = new CollectionExportQueue();
        var store = new CollectionExportJobStore();
        var processor = Substitute.For<ICollectionExportProcessor>();
        var job = new CollectionExportJob(Guid.NewGuid(), 10, 20);
        var state = CreateState(job);
        store.TryAdd(state);
        processor.ProcessAsync(job, Arg.Any<CancellationToken>())
            .Returns(Task.FromResult(new byte[] { 1, 2, 3 }));
        queue.TryEnqueue(job).Should().BeTrue();
        using var provider = CreateProvider(processor);
        var worker = CreateWorker(queue, store, provider);
        await worker.StartAsync(CancellationToken.None);
        try
        {
            await WaitUntilAsync(
                () => store.Get(job.JobId)?.Status ==
                      CollectionExportStatus.Completed);
            store.GetFileContent(job.JobId).Should().Equal(1, 2, 3);
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
        }
    }
    [Fact]
    public async Task ExecuteAsync_JobFails_ContinuesWithNextJob()
    {
        var queue = new CollectionExportQueue();
        var store = new CollectionExportJobStore();
        var processor = Substitute.For<ICollectionExportProcessor>();
        var first = new CollectionExportJob(Guid.NewGuid(), 10, 20);
        var second = new CollectionExportJob(Guid.NewGuid(), 11, 20);
        store.TryAdd(CreateState(first));
        store.TryAdd(CreateState(second));
        processor.ProcessAsync(first, Arg.Any<CancellationToken>())
            .Returns<Task<byte[]>>(
                _ => throw new InvalidOperationException("Test failure"));
        processor.ProcessAsync(second, Arg.Any<CancellationToken>())
            .Returns(Task.FromResult(new byte[] { 4, 5, 6 }));
        queue.TryEnqueue(first);
        queue.TryEnqueue(second);
        using var provider = CreateProvider(processor);
        var worker = CreateWorker(queue, store, provider);
        await worker.StartAsync(CancellationToken.None);
        try
        {
            await WaitUntilAsync(
                () => store.Get(second.JobId)?.Status ==
                      CollectionExportStatus.Completed);
            store.Get(first.JobId)!.Status.Should()
                .Be(CollectionExportStatus.Failed);
            store.Get(second.JobId)!.Status.Should()
                .Be(CollectionExportStatus.Completed);
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
        }
    }
    private static ServiceProvider CreateProvider(
        ICollectionExportProcessor processor)
    {
        var services = new ServiceCollection();
        services.AddSingleton(processor);
        return services.BuildServiceProvider();
    }
    private static CollectionExportWorker CreateWorker(
        ICollectionExportQueue queue,
        ICollectionExportJobStore store,
        ServiceProvider provider)
    {
        return new CollectionExportWorker(
            queue,
            store,
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<CollectionExportWorker>.Instance);
    }
    private static CollectionExportJobState CreateState(
        CollectionExportJob job)
    {
        return new CollectionExportJobState(
            job.JobId,
            job.CollectionId,
            job.OwnerId,
            CollectionExportStatus.Pending,
            DateTimeOffset.UtcNow,
            null,
            null,
            null);
    }
    private static async Task WaitUntilAsync(
        Func<bool> condition)
    {
        var timeout = DateTime.UtcNow.AddSeconds(5);
        while (!condition())
        {
            if (DateTime.UtcNow >= timeout)
                throw new TimeoutException("Worker did not finish in time.");

            await Task.Delay(20);
        }
    }
}
