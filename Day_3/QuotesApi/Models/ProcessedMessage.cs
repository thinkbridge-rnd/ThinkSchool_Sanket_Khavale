namespace QuotesApi.Models;

// Records that one consumer has applied one message. The unique key on
// (ConsumerName, MessageId) stops a duplicate delivery being applied twice.
public sealed class ProcessedMessage
{
    public const int MaxConsumerNameLength = 100;

    public string ConsumerName { get; private set; } = string.Empty;

    public Guid MessageId { get; private set; }

    public DateTimeOffset ProcessedAt { get; private set; }

    private ProcessedMessage()
    {
        // Required by EF Core.
    }

    public ProcessedMessage(
        string consumerName,
        Guid messageId,
        DateTimeOffset processedAt)
    {
        ConsumerName = consumerName;
        MessageId = messageId;
        ProcessedAt = processedAt;
    }
}
