namespace QuotesApi.Messaging;

public interface IQuoteLikedHandler
{
    // Stored with every processed message. Never change it, even if the
    // subscription is renamed, or old messages would look unprocessed.
    string ConsumerName { get; }

    // Runs inside the transaction of IdempotentMessageProcessor, which also saves
    // tracked changes. Implementations must use the same DbContext and not commit.
    Task ApplyAsync(QuoteLikedEvent quoteLiked, CancellationToken cancellationToken);
}
