using System.Text.Json;

namespace QuotesApi.Messaging;

public sealed record QuoteLikedEvent(
    Guid MessageId,
    string EventType,
    int QuoteId,
    int UserId,
    DateTimeOffset LikedAt)
{
    public const string TypeName = "QuoteLiked";

    private static readonly JsonSerializerOptions JsonOptions =
        new(JsonSerializerDefaults.Web);

    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions);

    /// <summary>
    /// Reads and validates a received event.
    /// </summary>
    /// <exception cref="InvalidMessageException">
    /// The message can never be processed.
    /// </exception>
    public static QuoteLikedEvent Parse(BinaryData body, string? brokerMessageId)
    {
        ReceivedFields? fields;

        try
        {
            fields = JsonSerializer.Deserialize<ReceivedFields>(body, JsonOptions);
        }
        catch (JsonException)
        {
            throw Invalid("The body is not valid QuoteLiked JSON.");
        }

        if (string.IsNullOrWhiteSpace(fields?.EventType))
            throw Invalid("eventType is missing.");

        if (fields.EventType != TypeName)
        {
            throw new InvalidMessageException(
                InvalidMessageException.UnsupportedEventType,
                $"Only {TypeName} events are supported.");
        }

        if (fields.MessageId is not { } messageId || messageId == Guid.Empty)
            throw Invalid("messageId is missing or empty.");

        // Both must identify the same event, or duplicates could be missed.
        if (!Guid.TryParse(brokerMessageId, out var brokerId) || brokerId != messageId)
            throw Invalid("messageId does not match the Service Bus MessageId.");

        if (fields.QuoteId is not { } quoteId || quoteId <= 0)
            throw Invalid("quoteId is missing or not positive.");

        if (fields.UserId is not { } userId || userId <= 0)
            throw Invalid("userId is missing or not positive.");

        if (fields.LikedAt is not { } likedAt)
            throw Invalid("likedAt is missing.");

        return new QuoteLikedEvent(messageId, TypeName, quoteId, userId, likedAt);
    }

    private static InvalidMessageException Invalid(string description) =>
        new(InvalidMessageException.InvalidPayload, description);

    // Nullable, so a missing field can be told apart from a zero or default value.
    private sealed record ReceivedFields(
        Guid? MessageId,
        string? EventType,
        int? QuoteId,
        int? UserId,
        DateTimeOffset? LikedAt);
}
