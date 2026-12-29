namespace QuotesApi.Models;

public sealed class CollectionActivity
{
    public const int MaxActivityTypeLength = 50;

    public long Id { get; private set; }

    public int CollectionId { get; private set; }

    public int QuoteId { get; private set; }

    public int UserId { get; private set; }

    public string ActivityType { get; private set; } = string.Empty;

    public Guid MessageId { get; private set; }

    // When the user liked the quote.
    public DateTimeOffset OccurredAt { get; private set; }

    // When the consumer processed the event and created this record.
    public DateTimeOffset CreatedAt { get; private set; }

    private CollectionActivity()
    {
        // Required by EF Core.
    }

    public CollectionActivity(
        int collectionId,
        int quoteId,
        int userId,
        string activityType,
        Guid messageId,
        DateTimeOffset occurredAt,
        DateTimeOffset createdAt)
    {
        CollectionId = collectionId;
        QuoteId = quoteId;
        UserId = userId;
        ActivityType = activityType;
        MessageId = messageId;
        OccurredAt = occurredAt;
        CreatedAt = createdAt;
    }
}
