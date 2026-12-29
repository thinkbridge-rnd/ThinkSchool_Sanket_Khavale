using FluentAssertions;
using QuotesApi.BackgroundJobs;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class BackgroundTaskQueueTests
{
    [Fact]
    public async Task DequeueAsync_JobsAreQueued_ReturnsJobsInFifoOrder()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        Func<CancellationToken, Task> firstJob =
            _ => Task.CompletedTask;
        Func<CancellationToken, Task> secondJob =
            _ => Task.CompletedTask;
        Func<CancellationToken, Task> thirdJob =
            _ => Task.CompletedTask;
        // Act
        await queue.QueueBackgroundWorkItemAsync(firstJob, CancellationToken.None);
        await queue.QueueBackgroundWorkItemAsync(secondJob, CancellationToken.None);
        await queue.QueueBackgroundWorkItemAsync(thirdJob, CancellationToken.None);
        var firstDequeued = await queue.DequeueAsync(CancellationToken.None);
        var secondDequeued = await queue.DequeueAsync(CancellationToken.None);
        var thirdDequeued = await queue.DequeueAsync(CancellationToken.None);
        // Assert
        firstDequeued.Should().BeSameAs(firstJob);
        secondDequeued.Should().BeSameAs(secondJob);
        thirdDequeued.Should().BeSameAs(thirdJob);
    }

    [Fact]
    public async Task DequeueAsync_QueueIsEmptyAndTokenIsCancelled_ThrowsOperationCanceledException()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        using var cancellation = new CancellationTokenSource();
        var dequeueTask = queue.DequeueAsync(cancellation.Token).AsTask();
        // Act
        cancellation.Cancel();
        Func<Task> act = async () => await dequeueTask;
        // Assert
        await act.Should()
            .ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task QueueBackgroundWorkItemAsync_NullWorkItem_ThrowsArgumentNullException()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        Func<CancellationToken, Task>? workItem = null;
        // Act
        Func<Task> act = async () =>
            await queue.QueueBackgroundWorkItemAsync(
                workItem!,
                CancellationToken.None);
        // Assert
        await act.Should()
            .ThrowAsync<ArgumentNullException>();
    }
    [Fact]
    public async Task QueueBackgroundWorkItemAsync_QueueIsFull_WaitsUntilSpaceIsAvailable()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        var job = new Func<CancellationToken, Task>(
            _ => Task.CompletedTask);
        for (var i = 0; i < 100; i++)
        {
            await queue.QueueBackgroundWorkItemAsync(
                job,
                CancellationToken.None);
        }
        using var cancellation = new CancellationTokenSource();
        // Act
        var enqueueTask = queue.QueueBackgroundWorkItemAsync(
            job,
            cancellation.Token).AsTask();
        // Assert - the 101st job must wait because capacity is 100.
        enqueueTask.IsCompleted.Should().BeFalse();
        await queue.DequeueAsync(CancellationToken.None);
        await enqueueTask.WaitAsync(TimeSpan.FromSeconds(5));
        enqueueTask.IsCompletedSuccessfully.Should().BeTrue();
    }
    [Fact]
    public async Task QueueBackgroundWorkItemAsync_CancellationRequested_ThrowsOperationCanceledException()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var job = new Func<CancellationToken, Task>(
            _ => Task.CompletedTask);
        // Act
        Func<Task> act = async () =>
            await queue.QueueBackgroundWorkItemAsync(
                job,
                cancellation.Token);
        // Assert
        await act.Should()
            .ThrowAsync<OperationCanceledException>();
    }
}