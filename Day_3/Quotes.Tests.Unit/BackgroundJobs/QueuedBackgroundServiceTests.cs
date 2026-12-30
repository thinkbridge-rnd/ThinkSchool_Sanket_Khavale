using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using QuotesApi.BackgroundJobs;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class QueuedBackgroundServiceTests
{
    [Fact]
    public async Task ExecuteAsync_JobIsQueued_ExecutesJob()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        var jobExecuted = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var service = new QueuedBackgroundService(
            queue,
            NullLogger<QueuedBackgroundService>.Instance);
        await queue.QueueBackgroundWorkItemAsync(
            _ =>
            {
                jobExecuted.SetResult();
                return Task.CompletedTask;
            },
            CancellationToken.None);
        // Act
        await service.StartAsync(CancellationToken.None);
        await jobExecuted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await service.StopAsync(CancellationToken.None);
        // Assert
        jobExecuted.Task.IsCompletedSuccessfully.Should().BeTrue();
    }
    [Fact]
    public async Task ExecuteAsync_JobThrowsException_ContinuesWithNextJob()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        var secondJobExecuted = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var service = new QueuedBackgroundService(
            queue,
            NullLogger<QueuedBackgroundService>.Instance);
        await queue.QueueBackgroundWorkItemAsync(
            _ => throw new InvalidOperationException("Demo failure"),
            CancellationToken.None);
        await queue.QueueBackgroundWorkItemAsync(
            _ =>
            {
                secondJobExecuted.SetResult();
                return Task.CompletedTask;
            },
            CancellationToken.None);
        // Act
        await service.StartAsync(CancellationToken.None);
        await secondJobExecuted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await service.StopAsync(CancellationToken.None);
        // Assert
        secondJobExecuted.Task.IsCompletedSuccessfully.Should().BeTrue();
    }
    [Fact]
    public async Task ExecuteAsync_ShutdownRequested_StopsWorker()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        var service = new QueuedBackgroundService(
            queue,
            NullLogger<QueuedBackgroundService>.Instance);
        // Act
        await service.StartAsync(CancellationToken.None);
        await service.StopAsync(CancellationToken.None);
        // Assert
        service.ExecuteTask.Should().NotBeNull();
        service.ExecuteTask!.IsCompleted.Should().BeTrue();
    }
    [Fact]
    public async Task ExecuteAsync_ShutdownRequested_CancelsRunningJob()
    {
        // Arrange
        var queue = new BackgroundTaskQueue();
        var jobStarted = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var jobCancelled = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var service = new QueuedBackgroundService(
            queue,
            NullLogger<QueuedBackgroundService>.Instance);
        await queue.QueueBackgroundWorkItemAsync(
            async cancellationToken =>
            {
                jobStarted.SetResult();

                try
                {
                    await Task.Delay(
                        Timeout.InfiniteTimeSpan,
                        cancellationToken);
                }
                catch (OperationCanceledException)
                    when (cancellationToken.IsCancellationRequested)
                {
                    jobCancelled.SetResult();
                    throw;
                }
            },
            CancellationToken.None);
        await service.StartAsync(CancellationToken.None);
        // Act
        await jobStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await service.StopAsync(CancellationToken.None);
        // Assert
        jobCancelled.Task.IsCompletedSuccessfully.Should().BeTrue();
    }
}