using System.Collections.Concurrent;
using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using QuotesApi.Infrastructure;

namespace QuotesApi.Tests;

public sealed class HttpResilienceTests
{
    [Fact]
    public async Task ResilientClient_RetriesTransientFailure_AndLogsRetry()
    {
        var handler = new TransientThenSuccessHandler();
        using var loggerProvider = new CapturingLoggerProvider();
        var services = new ServiceCollection();

        services.AddLogging(logging => logging.AddProvider(loggerProvider));
        services.AddResilientHttpClient();
        services.AddHttpClient(HttpResilienceExtensions.ResilientClientName)
            .ConfigurePrimaryHttpMessageHandler(() => handler);

        using var serviceProvider = services.BuildServiceProvider();
        var factory = serviceProvider.GetRequiredService<IHttpClientFactory>();
        using var client = factory.CreateClient(
            HttpResilienceExtensions.ResilientClientName);

        using var response = await client.GetAsync("https://quotes.test/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(2, handler.RequestCount);
        Assert.Contains(
            loggerProvider.Messages,
            message => message.Contains(
                "Retrying HTTP request",
                StringComparison.Ordinal));
    }

    private sealed class TransientThenSuccessHandler : HttpMessageHandler
    {
        public int RequestCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            RequestCount++;
            var statusCode = RequestCount == 1
                ? HttpStatusCode.ServiceUnavailable
                : HttpStatusCode.OK;

            return Task.FromResult(new HttpResponseMessage(statusCode));
        }
    }

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        private readonly ConcurrentQueue<string> _messages = new();

        public IEnumerable<string> Messages => _messages;

        public ILogger CreateLogger(string categoryName) =>
            new CapturingLogger(_messages);

        public void Dispose()
        {
        }

        private sealed class CapturingLogger(
            ConcurrentQueue<string> messages) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) =>
                logLevel >= LogLevel.Warning;

            public void Log<TState>(
                LogLevel logLevel,
                EventId eventId,
                TState state,
                Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                if (IsEnabled(logLevel))
                {
                    messages.Enqueue(formatter(state, exception));
                }
            }
        }
    }
}
