namespace QuotesApi.Messaging;

// A message that can never be processed, so retrying it is pointless. Reason and
// Message are stored on the dead-lettered message and must not contain its body.
public sealed class InvalidMessageException(string reason, string description)
    : Exception(description)
{
    public const string InvalidPayload = "InvalidPayload";
    public const string UnsupportedEventType = "UnsupportedEventType";

    public string Reason { get; } = reason;
}
