using QuotesApi.Messaging;

namespace QuotesApi.Models;

// An event saved in the same transaction as the change it describes, then
// published to Service Bus by a background worker.
public sealed class OutboxMessage
{
    public const int MaxEventTypeLength = 100;
    public const int MaxPayloadLength = 4000;
    public const int MaxLastErrorLength = 1000;

    public long Id { get; private set; }

    // Generated once, so every publication retry keeps the same identity.
    public Guid MessageId { get; private set; }

    public string EventType { get; private set; } = string.Empty;

    public string Payload { get; private set; } = string.Empty;

    public DateTimeOffset CreatedAt { get; private set; }

    // Counts claims, not completed sends. It goes up when a publisher claims the
    // row, so a crash or shutdown before the send still adds one.
    public int AttemptCount { get; private set; }

    // UTC DateTime, not DateTimeOffset: the publisher compares this column and
    // EF Core cannot translate DateTimeOffset comparisons on SQLite.
    // While a publisher holds the row, this is also when its claim expires.
    public DateTime NextAttemptAtUtc { get; private set; }

    // Null until Service Bus has accepted the message.
    public DateTime? PublishedAtUtc { get; private set; }

    public string? LastError { get; private set; }

    private OutboxMessage()
    {
        // Required by EF Core.
    }

    public static OutboxMessage ForQuoteLiked(QuoteLike like)
    {
        var quoteLiked = new QuoteLikedEvent(
            Guid.NewGuid(),
            QuoteLikedEvent.TypeName,
            like.QuoteId,
            like.UserId,
            like.LikedAt);

        return new OutboxMessage
        {
            MessageId = quoteLiked.MessageId,
            EventType = quoteLiked.EventType,
            Payload = quoteLiked.ToJson(),
            CreatedAt = like.LikedAt,
            NextAttemptAtUtc = like.LikedAt.UtcDateTime
        };
    }
}
