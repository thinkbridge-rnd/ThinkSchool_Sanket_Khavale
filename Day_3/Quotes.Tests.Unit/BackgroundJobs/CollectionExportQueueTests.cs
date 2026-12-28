using FluentAssertions;
using QuotesApi.BackgroundJobs;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class CollectionExportQueueTests
{
    [Fact]
    public async Task DequeueAsync_JobsAreQueued_ReturnsJobsInFifoOrder()
    {
        var queue = new CollectionExportQueue();
        var first = new CollectionExportJob(Guid.NewGuid(), 1, 10);
        var second = new CollectionExportJob(Guid.NewGuid(), 2, 10);
        var third = new CollectionExportJob(Guid.NewGuid(), 3, 10);
        queue.TryEnqueue(first).Should().BeTrue();
        queue.TryEnqueue(second).Should().BeTrue();
        queue.TryEnqueue(third).Should().BeTrue();
        (await queue.DequeueAsync(CancellationToken.None)).Should().Be(first);
        (await queue.DequeueAsync(CancellationToken.None)).Should().Be(second);
        (await queue.DequeueAsync(CancellationToken.None)).Should().Be(third);
    }

    [Fact]
    public async Task DequeueAsync_QueueIsEmptyAndTokenIsCancelled_ThrowsOperationCanceledException()
    {
        var queue = new CollectionExportQueue();
        using var cancellation = new CancellationTokenSource();
        var dequeueTask = queue.DequeueAsync(cancellation.Token).AsTask();
        cancellation.Cancel();
        Func<Task> act = async () => await dequeueTask;
        await act.Should().ThrowAsync<OperationCanceledException>();
    }
    [Fact]
    public void TryEnqueue_NullJob_ThrowsArgumentNullException()
    {
        var queue = new CollectionExportQueue();
        Action act = () => queue.TryEnqueue(null!);
        act.Should().Throw<ArgumentNullException>();
    }
    [Fact]
    public void TryEnqueue_QueueIsFull_ReturnsFalseImmediately()
    {
        var queue = new CollectionExportQueue();
        for (var i = 0; i < 100; i++)
        {
            queue.TryEnqueue(
                new CollectionExportJob(Guid.NewGuid(), i + 1, 10))
                .Should().BeTrue();
        }
        var result = queue.TryEnqueue(
            new CollectionExportJob(Guid.NewGuid(), 101, 10));
        result.Should().BeFalse();
    }
}