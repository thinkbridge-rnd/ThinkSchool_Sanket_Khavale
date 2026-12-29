namespace QuotesApi.Messaging;

public sealed class ServiceBusOptions
{
    public const string SectionName = "ServiceBus";

    // Host name only, for example "my-namespace.servicebus.windows.net".
    // Sign-in uses Microsoft Entra ID, so there is no connection string.
    public string FullyQualifiedNamespace { get; set; } = string.Empty;

    public string TopicName { get; set; } = string.Empty;

    public string AnalyticsSubscriptionName { get; set; } = string.Empty;

    public string ActivitySubscriptionName { get; set; } = string.Empty;

    // Each part has its own switch, and all are off by default.
    public bool PublisherEnabled { get; set; }

    public bool AnalyticsConsumerEnabled { get; set; }

    public bool ActivityConsumerEnabled { get; set; }
}
