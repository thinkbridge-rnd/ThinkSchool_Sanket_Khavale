using FluentAssertions;
using QuotesApi.BackgroundJobs;

namespace Quotes.Tests.Unit.BackgroundJobs;

public class CollectionExportJobStoreTests
{
    [Fact]
    public void TryAdd_ValidState_StoresJob()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        store.TryAdd(state).Should().BeTrue();
        store.Get(state.JobId).Should().Be(state);
    }
    [Fact]
    public void TryAdd_DuplicateJobId_ReturnsFalse()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        store.TryAdd(state).Should().BeTrue();
        store.TryAdd(state).Should().BeFalse();
    }
    [Fact]
    public void TryMarkProcessing_PendingJob_ChangesStatus()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        var startedAt = DateTimeOffset.UtcNow;
        store.TryAdd(state).Should().BeTrue();
        store.TryMarkProcessing(state.JobId, startedAt).Should().BeTrue();
        var updated = store.Get(state.JobId)!;
        updated.Status.Should().Be(CollectionExportStatus.Processing);
        updated.StartedAt.Should().Be(startedAt);
    }
    [Fact]
    public void TryComplete_ProcessingJob_StoresFileAndChangesStatus()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        var file = new byte[] { 1, 2, 3 };
        var completedAt = DateTimeOffset.UtcNow;
        store.TryAdd(state);
        store.TryMarkProcessing(state.JobId, DateTimeOffset.UtcNow);
        store.TryComplete(state.JobId, file, completedAt).Should().BeTrue();
        store.Get(state.JobId)!.Status.Should().Be(CollectionExportStatus.Completed);
        store.Get(state.JobId)!.CompletedAt.Should().Be(completedAt);
        store.GetFileContent(state.JobId).Should().Equal(file);
    }
    [Fact]
    public void TryFail_ProcessingJob_ChangesStatus()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        store.TryAdd(state);
        store.TryMarkProcessing(state.JobId, DateTimeOffset.UtcNow);
        store.TryFail(state.JobId, "Export failed.", DateTimeOffset.UtcNow)
            .Should().BeTrue();
        var updated = store.Get(state.JobId)!;
        updated.Status.Should().Be(CollectionExportStatus.Failed);
        updated.ErrorMessage.Should().Be("Export failed.");
    }
    [Fact]
    public void TryComplete_PendingJob_ReturnsFalse()
    {
        var store = new CollectionExportJobStore();
        var state = CreateState();
        store.TryAdd(state);
        store.TryComplete(
            state.JobId,
            [1, 2, 3],
            DateTimeOffset.UtcNow).Should().BeFalse();
    }
    private static CollectionExportJobState CreateState()
    {
        return new CollectionExportJobState(
            Guid.NewGuid(),
            1,
            10,
            CollectionExportStatus.Pending,
            DateTimeOffset.UtcNow,
            null,
            null,
            null);
    }
}