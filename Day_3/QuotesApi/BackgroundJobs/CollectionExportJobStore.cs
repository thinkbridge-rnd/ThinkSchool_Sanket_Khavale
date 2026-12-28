namespace QuotesApi.BackgroundJobs;

public sealed class CollectionExportJobStore : ICollectionExportJobStore
{
    private readonly object _lock = new();
    private readonly Dictionary<Guid, CollectionExportJobState> _jobs = [];
    private readonly Dictionary<Guid, byte[]> _files = [];
    public bool TryAdd(CollectionExportJobState state)
    {
        lock (_lock)
        {
            return _jobs.TryAdd(state.JobId, state);
        }
    }
    public CollectionExportJobState? Get(Guid jobId)
    {
        lock (_lock)
        {
            return _jobs.GetValueOrDefault(jobId);
        }
    }
    public bool TryMarkProcessing(Guid jobId, DateTimeOffset startedAt)
    {
        lock (_lock)
        {
            if (!_jobs.TryGetValue(jobId, out var state) ||
                state.Status != CollectionExportStatus.Pending)
            {
                return false;
            }

            _jobs[jobId] = state with
            {
                Status = CollectionExportStatus.Processing,
                StartedAt = startedAt
            };

            return true;
        }
    }

    public bool TryComplete(
        Guid jobId,
        byte[] fileContent,
        DateTimeOffset completedAt)
    {
        ArgumentNullException.ThrowIfNull(fileContent);

        lock (_lock)
        {
            if (!_jobs.TryGetValue(jobId, out var state) ||
                state.Status != CollectionExportStatus.Processing)
            {
                return false;
            }

            _files[jobId] = fileContent.ToArray();

            _jobs[jobId] = state with
            {
                Status = CollectionExportStatus.Completed,
                CompletedAt = completedAt
            };

            return true;
        }
    }

    public bool TryFail(
        Guid jobId,
        string errorMessage,
        DateTimeOffset completedAt)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(errorMessage);

        lock (_lock)
        {
            if (!_jobs.TryGetValue(jobId, out var state) ||
                state.Status != CollectionExportStatus.Processing)
            {
                return false;
            }

            _jobs[jobId] = state with
            {
                Status = CollectionExportStatus.Failed,
                CompletedAt = completedAt,
                ErrorMessage = errorMessage
            };

            return true;
        }
    }

    public byte[]? GetFileContent(Guid jobId)
    {
        lock (_lock)
        {
            return _files.TryGetValue(jobId, out var content)
                ? content.ToArray()
                : null;
        }
    }
    public bool TryRemovePending(Guid jobId)
    {
        lock (_lock)
        {
            if (!_jobs.TryGetValue(jobId, out var state) ||
                state.Status != CollectionExportStatus.Pending)
            {
                return false;
            }

            return _jobs.Remove(jobId);
        }
    }
}