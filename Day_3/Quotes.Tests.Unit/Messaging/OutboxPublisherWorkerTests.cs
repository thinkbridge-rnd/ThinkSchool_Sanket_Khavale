using System.Diagnostics;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using QuotesApi.Messaging;

namespace Quotes.Tests.Unit.Messaging;

public class OutboxPublisherWorkerTests
{
    [Fact]
    public async Task FailedPass_DoesNotStopWorker_AndNextPassPublishes()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sent = new TaskCompletionSource();
        var sender = new FakeServiceBusSender
        {
            OnSend = (_, _) =>
            {
                sent.TrySetResult();
                return Task.CompletedTask;
            }
        };
        var passes = 0;
        await using var provider = CreateProvider(() =>
            Interlocked.Increment(ref passes) == 1
                ? throw new InvalidOperationException("database unavailable")
                : database.CreatePublisher(sender));
        using var worker = CreateWorker(provider);

        await worker.StartAsync(CancellationToken.None);
        await sent.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await worker.StopAsync(CancellationToken.None);

        passes.Should().BeGreaterThanOrEqualTo(2);
        worker.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
        (await database.GetMessageAsync(message.Id)).PublishedAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task StopAsync_DuringSend_EndsPromptlyWithoutError()
    {
        await using var database = await OutboxTestDatabase.CreateAsync();
        var message = await database.AddMessageAsync();
        var sending = new TaskCompletionSource();
        var sender = new FakeServiceBusSender
        {
            OnSend = async (_, token) =>
            {
                sending.TrySetResult();
                await Task.Delay(Timeout.Infinite, token);
            }
        };
        await using var provider = CreateProvider(() => database.CreatePublisher(sender));
        using var worker = CreateWorker(provider);
        await worker.StartAsync(CancellationToken.None);
        await sending.Task.WaitAsync(TimeSpan.FromSeconds(20));

        var stopwatch = Stopwatch.StartNew();
        await worker.StopAsync(CancellationToken.None);

        stopwatch.Elapsed.Should().BeLessThan(TimeSpan.FromSeconds(10));
        worker.ExecuteTask!.IsCompletedSuccessfully.Should().BeTrue();
        sender.Sent.Should().ContainSingle();
        (await database.GetMessageAsync(message.Id)).PublishedAtUtc.Should().BeNull();
    }

    private static ServiceProvider CreateProvider(Func<OutboxPublisher> createPublisher) =>
        new ServiceCollection()
            .AddScoped(_ => createPublisher())
            .BuildServiceProvider();

    private static OutboxPublisherWorker CreateWorker(ServiceProvider provider) =>
        new(
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OutboxPublisherWorker>.Instance);
}
