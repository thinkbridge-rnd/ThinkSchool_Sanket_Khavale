using System.Threading.Channels;

namespace QuotesApi.BackgroundJobs;

public sealed class CollectionExportQueue : ICollectionExportQueue
{
    private readonly Channel<CollectionExportJob> _queue;

    public CollectionExportQueue()
    {
        var options = new BoundedChannelOptions(100)
        {
            SingleReader = true,
            SingleWriter = false,
            FullMode = BoundedChannelFullMode.Wait,
            AllowSynchronousContinuations = false
        };
        _queue = Channel.CreateBounded<CollectionExportJob>(options);
    }

    public bool TryEnqueue(CollectionExportJob job)
    {
        ArgumentNullException.ThrowIfNull(job);
        return _queue.Writer.TryWrite(job);
    }

    public async ValueTask<CollectionExportJob> DequeueAsync(
        CancellationToken cancellationToken)
    {
        return await _queue.Reader.ReadAsync(cancellationToken);
    }
}