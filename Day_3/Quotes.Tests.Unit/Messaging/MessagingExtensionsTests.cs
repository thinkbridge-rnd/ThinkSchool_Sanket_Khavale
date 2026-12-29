using Azure.Messaging.ServiceBus;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using QuotesApi.Messaging;

namespace Quotes.Tests.Unit.Messaging;

public class MessagingExtensionsTests
{
    private const string Namespace = "example.servicebus.windows.net";
    private const string Publisher = "ServiceBus:PublisherEnabled";
    private const string Analytics = "ServiceBus:AnalyticsConsumerEnabled";
    private const string Activity = "ServiceBus:ActivityConsumerEnabled";

    [Theory]
    [InlineData(null)]
    [InlineData("false")]
    public void AddMessaging_WhenDisabledOrNotConfigured_RegistersNothing(string? enabled)
    {
        var builder = CreateBuilder(
            (Publisher, enabled), (Analytics, enabled), (Activity, enabled));
        var before = builder.Services.Count;

        builder.AddMessaging();

        builder.Services.Should().HaveCount(before);
    }

    [Fact]
    public async Task AddMessaging_WhenPublisherEnabled_RegistersSharedSenderAndWorker()
    {
        var builder = CreateBuilder((Publisher, "true"));

        builder.AddMessaging();

        builder.Services.Should().ContainSingle(service =>
            service.ServiceType == typeof(OutboxPublisher) &&
            service.Lifetime == ServiceLifetime.Scoped);

        // Builds the client offline. This does not show that the topic exists.
        await using var provider = builder.Services.BuildServiceProvider();
        GetWorkers(provider).Should().ContainSingle()
            .Which.Should().BeOfType<OutboxPublisherWorker>();
        var sender = provider.GetRequiredService<ServiceBusSender>();
        sender.EntityPath.Should().Be("quotes-events");
        sender.FullyQualifiedNamespace.Should().Be(Namespace);
        provider.GetRequiredService<ServiceBusSender>().Should().BeSameAs(sender);
    }

    [Theory]
    [InlineData(Analytics, typeof(QuoteLikedConsumerWorker<QuoteAnalyticsHandler>))]
    [InlineData(Activity, typeof(QuoteLikedConsumerWorker<CollectionActivityHandler>))]
    public async Task AddMessaging_WhenOneConsumerEnabled_RegistersOnlyThatConsumer(
        string enabledSwitch,
        Type expectedWorker)
    {
        var builder = CreateBuilder((enabledSwitch, "true"));

        builder.AddMessaging();

        await using var provider = builder.Services.BuildServiceProvider();
        GetWorkers(provider).Should().ContainSingle()
            .Which.Should().BeOfType(expectedWorker);
        provider.GetService<ServiceBusSender>().Should().BeNull();
    }

    [Fact]
    public async Task AddMessaging_WhenEverythingEnabled_SharesOneClient()
    {
        var builder = CreateBuilder(
            (Publisher, "true"), (Analytics, "true"), (Activity, "true"));

        builder.AddMessaging();

        await using var provider = builder.Services.BuildServiceProvider();
        GetWorkers(provider).Should().HaveCount(3);
        provider.GetServices<ServiceBusClient>().Should().ContainSingle();
    }

    [Theory]
    [InlineData(Publisher, null)]
    [InlineData(Analytics, null)]
    [InlineData(Activity, "Endpoint=sb://example.servicebus.windows.net/;SharedAccessKey=secret-value")]
    public void AddMessaging_WhenEnabledWithInvalidNamespace_FailsWithoutRevealingValue(
        string enabledSwitch,
        string? fullyQualifiedNamespace)
    {
        var builder = CreateBuilder(
            (enabledSwitch, "true"),
            ("ServiceBus:FullyQualifiedNamespace", fullyQualifiedNamespace));

        var act = () => builder.AddMessaging();

        act.Should().Throw<InvalidOperationException>()
            .Where(exception =>
                exception.Message.StartsWith("ServiceBus:FullyQualifiedNamespace must") &&
                !exception.Message.Contains("secret-value"));
    }

    [Theory]
    [InlineData(Publisher, "ServiceBus:TopicName")]
    [InlineData(Analytics, "ServiceBus:AnalyticsSubscriptionName")]
    [InlineData(Activity, "ServiceBus:ActivitySubscriptionName")]
    public void AddMessaging_WhenEnabledWithoutRequiredName_Fails(
        string enabledSwitch,
        string missingSetting)
    {
        var builder = CreateBuilder((enabledSwitch, "true"), (missingSetting, " "));

        var act = () => builder.AddMessaging();

        act.Should().Throw<InvalidOperationException>()
            .WithMessage($"{missingSetting} must be set*");
    }

    [Fact]
    public void AddMessaging_WhenConsumersShareASubscription_Fails()
    {
        var builder = CreateBuilder(
            (Analytics, "true"),
            (Activity, "true"),
            ("ServiceBus:ActivitySubscriptionName", "quote-analytics"));

        var act = () => builder.AddMessaging();

        act.Should().Throw<InvalidOperationException>()
            .WithMessage("*different subscriptions*");
    }

    // The host registers workers of its own, such as the web server.
    private static IEnumerable<IHostedService> GetWorkers(IServiceProvider provider) =>
        provider.GetServices<IHostedService>()
            .Where(service => service.GetType().Namespace == "QuotesApi.Messaging");

    private static WebApplicationBuilder CreateBuilder(
        params (string Key, string? Value)[] settings)
    {
        var values = new Dictionary<string, string?>
        {
            ["ServiceBus:FullyQualifiedNamespace"] = Namespace,
            ["ServiceBus:TopicName"] = "quotes-events",
            ["ServiceBus:AnalyticsSubscriptionName"] = "quote-analytics",
            ["ServiceBus:ActivitySubscriptionName"] = "collection-activity"
        };

        foreach (var (key, value) in settings)
            values[key] = value;

        var builder = WebApplication.CreateBuilder();
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(values);
        return builder;
    }
}
