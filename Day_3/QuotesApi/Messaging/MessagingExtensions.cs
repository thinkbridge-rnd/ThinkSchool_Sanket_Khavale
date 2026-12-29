using Azure.Identity;
using Azure.Messaging.ServiceBus;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace QuotesApi.Messaging;

public static class MessagingExtensions
{
    // Registers only the parts that are enabled. When all are disabled, no
    // Service Bus client, sender, receiver or worker is registered.
    public static WebApplicationBuilder AddMessaging(
        this WebApplicationBuilder builder)
    {
        var options = builder.Configuration
            .GetSection(ServiceBusOptions.SectionName)
            .Get<ServiceBusOptions>() ?? new ServiceBusOptions();

        if (!options.PublisherEnabled &&
            !options.AnalyticsConsumerEnabled &&
            !options.ActivityConsumerEnabled)
        {
            return builder;
        }

        ValidateSettings(options);
        AddClient(builder.Services, options);

        if (options.PublisherEnabled)
            AddPublisher(builder.Services, options);

        if (options.AnalyticsConsumerEnabled)
        {
            AddConsumer<QuoteAnalyticsHandler>(
                builder.Services, options, options.AnalyticsSubscriptionName);
        }

        if (options.ActivityConsumerEnabled)
        {
            AddConsumer<CollectionActivityHandler>(
                builder.Services, options, options.ActivitySubscriptionName);
        }

        return builder;
    }

    private static void AddClient(
        IServiceCollection services,
        ServiceBusOptions options)
    {
        services.AddSingleton(_ => new ServiceBusClient(
            options.FullyQualifiedNamespace,
            new DefaultAzureCredential(),
            new ServiceBusClientOptions
            {
                // All tries together must fit inside OutboxPublisher.SendTimeout.
                RetryOptions = new ServiceBusRetryOptions
                {
                    Mode = ServiceBusRetryMode.Exponential,
                    MaxRetries = 2,
                    TryTimeout = TimeSpan.FromSeconds(8),
                    Delay = TimeSpan.FromMilliseconds(500),
                    MaxDelay = TimeSpan.FromSeconds(2)
                }
            }));
    }

    private static void AddPublisher(
        IServiceCollection services,
        ServiceBusOptions options)
    {
        // Creating a sender does not contact Azure. A missing topic or missing
        // permission only appears as an error on the first send.
        services.AddSingleton(provider => provider
            .GetRequiredService<ServiceBusClient>()
            .CreateSender(options.TopicName));

        services.AddScoped<OutboxPublisher>();
        services.AddHostedService<OutboxPublisherWorker>();
    }

    // The maximum delivery count belongs to the subscription in Azure. It cannot
    // be set from here.
    private static void AddConsumer<THandler>(
        IServiceCollection services,
        ServiceBusOptions options,
        string subscriptionName)
        where THandler : class, IQuoteLikedHandler
    {
        services.TryAddScoped<IdempotentMessageProcessor>();
        services.AddScoped<THandler>();
        services.AddHostedService(provider => new QuoteLikedConsumerWorker<THandler>(
            provider.GetRequiredService<ServiceBusClient>(),
            options.TopicName,
            subscriptionName,
            provider.GetRequiredService<IServiceScopeFactory>(),
            TimeProvider.System,
            provider.GetRequiredService<ILogger<QuoteLikedConsumerWorker<THandler>>>()));
    }

    // Checks the settings only, not whether the namespace, topic or subscriptions
    // exist.
    private static void ValidateSettings(ServiceBusOptions options)
    {
        // The value is not repeated in the message, in case someone pastes a
        // connection string containing a key.
        if (Uri.CheckHostName(options.FullyQualifiedNamespace) != UriHostNameType.Dns)
        {
            throw new InvalidOperationException(
                "ServiceBus:FullyQualifiedNamespace must be a host name such as " +
                "my-namespace.servicebus.windows.net when messaging is enabled.");
        }

        RequireSetting(options.TopicName, nameof(options.TopicName));

        if (options.AnalyticsConsumerEnabled)
        {
            RequireSetting(
                options.AnalyticsSubscriptionName,
                nameof(options.AnalyticsSubscriptionName));
        }

        if (options.ActivityConsumerEnabled)
        {
            RequireSetting(
                options.ActivitySubscriptionName,
                nameof(options.ActivitySubscriptionName));
        }

        // On one shared subscription each event would reach only one consumer.
        if (options.AnalyticsConsumerEnabled &&
            options.ActivityConsumerEnabled &&
            string.Equals(
                options.AnalyticsSubscriptionName,
                options.ActivitySubscriptionName,
                StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "The two Service Bus consumers must use different subscriptions.");
        }
    }

    private static void RequireSetting(string value, string name)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new InvalidOperationException(
                $"{ServiceBusOptions.SectionName}:{name} must be set when it is used by an enabled part.");
        }
    }
}
