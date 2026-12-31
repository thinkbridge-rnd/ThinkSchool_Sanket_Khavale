using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Polly.CircuitBreaker;
using Polly.RateLimiting;
using Polly.Timeout;
using QuotesApi.Infrastructure;

namespace QuotesApi.Tests;

public sealed class HttpResilienceTests
{
    private const string Url = "https://quotes.test/health";
    private const int MinimumThroughput = 4;
    private const int BulkheadLimit = 20;
    private static readonly TimeSpan PastBreakDuration = TimeSpan.FromSeconds(31);
    private static readonly TimeSpan WaitLimit = TimeSpan.FromSeconds(30);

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

    // ---------- Retry ----------

    [Fact]
    public async Task FailingGet_IsAttemptedFourTimes_ButCountsOnceForTheCircuit()
    {
        using var host = new ResilientHost();

        Assert.Equal(HttpStatusCode.ServiceUnavailable, await host.GetAsync());

        // Four failed attempts would open a circuit breaker placed inside retry.
        Assert.Equal(4, host.RequestCount);
        Assert.Empty(host.CircuitLog);
    }

    [Theory]
    [InlineData("POST")]
    [InlineData("PUT")]
    [InlineData("PATCH")]
    [InlineData("DELETE")]
    [InlineData("CONNECT")]
    public async Task FailingUnsafeRequest_IsNotRetried(string method)
    {
        using var host = new ResilientHost();

        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            await host.SendAsync(new HttpMethod(method)));

        Assert.Equal(1, host.RequestCount);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest)]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.NotFound)]
    public async Task GetWithNonTransientStatusCode_IsNotRetried(HttpStatusCode statusCode)
    {
        using var host = new ResilientHost();
        host.Respond(statusCode);

        Assert.Equal(statusCode, await host.GetAsync());

        Assert.Equal(1, host.RequestCount);
    }

    [Fact]
    public async Task CallerCancellation_IsNotRetried_AndDoesNotOpenTheCircuit()
    {
        using var host = new ResilientHost();

        for (var i = 1; i <= MinimumThroughput; i++)
        {
            using var caller = new CancellationTokenSource();
            host.Respond(async (_, token) =>
            {
                caller.Cancel();
                await Task.Delay(Timeout.Infinite, token);
                return HttpStatusCode.OK;
            });

            await Assert.ThrowsAnyAsync<OperationCanceledException>(
                () => host.SendAsync(HttpMethod.Get, cancellationToken: caller.Token));
            Assert.Equal(i, host.RequestCount);
        }

        host.Respond(HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.OK, await host.GetAsync());
        Assert.Empty(host.CircuitLog);
    }

    // ---------- Circuit breaker ----------
    // These use POST: it is not retried, so there is no backoff to wait for.

    [Fact]
    public async Task Circuit_OpensAfterFourFailures_AndStopsSendingRequests()
    {
        using var host = new ResilientHost();

        await host.OpenCircuitAsync();
        await Assert.ThrowsAsync<BrokenCircuitException>(() => host.PostAsync());

        Assert.Equal(MinimumThroughput, host.RequestCount);
        Assert.Equal([(LogLevel.Error, "opened")], host.CircuitLog);
    }

    [Fact]
    public async Task Circuit_AfterBreakDuration_ClosesWhenTrialRequestSucceeds()
    {
        using var host = new ResilientHost();
        await host.OpenCircuitAsync();
        host.Respond(HttpStatusCode.OK);

        host.Clock.Advance(PastBreakDuration);

        Assert.Equal(HttpStatusCode.OK, await host.PostAsync());
        Assert.Equal(HttpStatusCode.OK, await host.PostAsync());
        Assert.Equal(
            [
                (LogLevel.Error, "opened"),
                (LogLevel.Warning, "half-opened"),
                (LogLevel.Information, "closed")
            ],
            host.CircuitLog);
    }

    [Fact]
    public async Task Circuit_AfterBreakDuration_ReopensWhenTrialRequestFails()
    {
        using var host = new ResilientHost();
        await host.OpenCircuitAsync();

        host.Clock.Advance(PastBreakDuration);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, await host.PostAsync());
        await Assert.ThrowsAsync<BrokenCircuitException>(() => host.PostAsync());
        Assert.Equal(MinimumThroughput + 1, host.RequestCount);
        Assert.Equal(
            [
                (LogLevel.Error, "opened"),
                (LogLevel.Warning, "half-opened"),
                (LogLevel.Error, "opened")
            ],
            host.CircuitLog);
    }

    [Theory]
    [InlineData(HttpStatusCode.RequestTimeout, true)]
    [InlineData(HttpStatusCode.TooManyRequests, true)]
    [InlineData(HttpStatusCode.InternalServerError, true)]
    [InlineData(HttpStatusCode.GatewayTimeout, true)]
    [InlineData(HttpStatusCode.BadRequest, false)]
    [InlineData(HttpStatusCode.Unauthorized, false)]
    [InlineData(HttpStatusCode.NotFound, false)]
    public async Task Circuit_CountsOnlyTransientStatusCodes(
        HttpStatusCode statusCode,
        bool opens)
    {
        using var host = new ResilientHost();
        host.Respond(statusCode);

        for (var i = 0; i < MinimumThroughput; i++)
            Assert.Equal(statusCode, await host.PostAsync());

        Assert.Equal(opens, host.CircuitLog.Count == 1);
    }

    [Fact]
    public async Task Circuit_CountsConnectionFailures()
    {
        using var host = new ResilientHost();
        host.Respond((_, _) => throw new HttpRequestException("Connection refused"));

        for (var i = 0; i < MinimumThroughput; i++)
            await Assert.ThrowsAsync<HttpRequestException>(() => host.PostAsync());

        await Assert.ThrowsAsync<BrokenCircuitException>(() => host.PostAsync());
    }

    [Fact]
    public async Task Circuit_OpenForOneAuthority_DoesNotBlockAnother()
    {
        const string diagnostics = "http://127.0.0.1:8080/health";
        const string entra =
            "https://login.microsoftonline.com/tenant/v2.0/.well-known/openid-configuration";
        using var host = new ResilientHost();
        await host.OpenCircuitAsync(diagnostics);
        host.Respond(HttpStatusCode.OK);

        await Assert.ThrowsAsync<BrokenCircuitException>(() => host.PostAsync(diagnostics));
        Assert.Equal(HttpStatusCode.OK, await host.GetAsync(entra));
    }

    // ---------- Timeouts ----------

    [Fact]
    public async Task HangingAttempt_IsCancelledAndRetried()
    {
        using var host = new ResilientHost();
        var firstAttemptCancelled = false;
        host.Respond(async (attempt, token) =>
        {
            if (attempt == 1)
            {
                try
                {
                    await Task.Delay(Timeout.Infinite, token);
                }
                catch (OperationCanceledException)
                {
                    firstAttemptCancelled = true;
                    throw;
                }
            }

            return HttpStatusCode.OK;
        });

        Assert.Equal(HttpStatusCode.OK, await host.GetAsync().WaitAsync(WaitLimit));

        Assert.True(firstAttemptCancelled);
        Assert.Equal(2, host.RequestCount);
    }

    [Fact]
    public async Task OverallTimeout_EndsTheRequest_AndOpensTheCircuit()
    {
        // Each attempt fails at once and asks for a 60 second wait, so only the overall
        // 10 second timeout can end the request. Timers run 50 times faster than normal.
        using var host = new ResilientHost(timerSpeed: 50);
        host.RetryAfter = TimeSpan.FromSeconds(60);

        for (var i = 0; i < MinimumThroughput; i++)
        {
            await Assert.ThrowsAsync<TimeoutRejectedException>(
                () => host.GetAsync().WaitAsync(WaitLimit));
        }

        await Assert.ThrowsAsync<BrokenCircuitException>(() => host.GetAsync());
        Assert.Equal(MinimumThroughput, host.RequestCount);
    }

    // ---------- Bulkhead ----------

    [Fact]
    public async Task Bulkhead_RejectsExcessRequests_WithoutOpeningTheCircuit()
    {
        using var host = new ResilientHost();
        var release = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var allRunning = new TaskCompletionSource(
            TaskCreationOptions.RunContinuationsAsynchronously);
        host.Respond(async (attempt, _) =>
        {
            if (attempt == BulkheadLimit)
                allRunning.SetResult();

            await release.Task;
            return HttpStatusCode.OK;
        });
        var running = Enumerable.Range(0, BulkheadLimit)
            .Select(_ => host.PostAsync())
            .ToArray();
        await allRunning.Task.WaitAsync(WaitLimit);

        for (var i = 0; i < BulkheadLimit * 2; i++)
            await Assert.ThrowsAsync<RateLimiterRejectedException>(() => host.PostAsync());

        Assert.Equal(BulkheadLimit, host.RequestCount);
        Assert.Contains(host.Messages, message => message.StartsWith("Bulkhead full"));

        release.SetResult();
        var results = await Task.WhenAll(running).WaitAsync(WaitLimit);
        Assert.All(results, status => Assert.Equal(HttpStatusCode.OK, status));
        Assert.Equal(HttpStatusCode.OK, await host.PostAsync());
        Assert.Empty(host.CircuitLog);
    }

    [Theory]
    [InlineData(false)] // the last request fails
    [InlineData(true)]  // the last request is cancelled by its caller
    public async Task Bulkhead_ReleasesPermit_WhenRequestDoesNotSucceed(bool cancelled)
    {
        using var host = new ResilientHost();
        using var caller = new CancellationTokenSource();
        var releaseOthers = NewSignal();
        var othersRunning = NewSignal();
        var lastRunning = NewSignal();
        var failLast = NewSignal();
        host.Respond(async (attempt, token) =>
        {
            if (attempt > BulkheadLimit)
                return HttpStatusCode.OK;

            if (attempt == BulkheadLimit)
            {
                lastRunning.SetResult();
                await failLast.Task.WaitAsync(token);
                throw new HttpRequestException("Connection lost");
            }

            if (attempt == BulkheadLimit - 1)
                othersRunning.SetResult();

            await releaseOthers.Task;
            return HttpStatusCode.OK;
        });

        // Keep every permit but one busy, then take the last one.
        var others = Enumerable.Range(0, BulkheadLimit - 1)
            .Select(_ => host.PostAsync())
            .ToArray();
        await othersRunning.Task.WaitAsync(WaitLimit);
        var last = host.SendAsync(HttpMethod.Post, cancellationToken: caller.Token);
        await lastRunning.Task.WaitAsync(WaitLimit);
        await Assert.ThrowsAsync<RateLimiterRejectedException>(() => host.PostAsync());

        if (cancelled)
        {
            caller.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => last);
        }
        else
        {
            failLast.SetResult();
            await Assert.ThrowsAsync<HttpRequestException>(() => last);
        }

        // The others still hold their permits, so this one needs the released permit.
        Assert.Equal(HttpStatusCode.OK, await host.PostAsync());

        releaseOthers.SetResult();
        await Task.WhenAll(others).WaitAsync(WaitLimit);
    }

    // ---------- Helpers ----------

    private static TaskCompletionSource NewSignal() =>
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>The real client registration over a scripted handler and a fake clock.</summary>
    private sealed class ResilientHost : IDisposable
    {
        private readonly ScriptedHandler _handler = new();
        private readonly CapturingLoggerProvider _logs = new();
        private readonly ServiceProvider _provider;
        private readonly HttpClient _client;

        public ResilientHost(int timerSpeed = 1)
        {
            Clock = new FakeTimeProvider(timerSpeed);

            var services = new ServiceCollection();
            services.AddLogging(logging => logging.AddProvider(_logs));
            services.AddSingleton<TimeProvider>(Clock);
            services.AddResilientHttpClient();
            services.AddHttpClient(HttpResilienceExtensions.ResilientClientName)
                .ConfigurePrimaryHttpMessageHandler(() => _handler);

            _provider = services.BuildServiceProvider();
            _client = _provider.GetRequiredService<IHttpClientFactory>()
                .CreateClient(HttpResilienceExtensions.ResilientClientName);
        }

        public FakeTimeProvider Clock { get; }

        public int RequestCount => _handler.RequestCount;

        public TimeSpan? RetryAfter
        {
            set => _handler.RetryAfter = value;
        }

        public IEnumerable<string> Messages => _logs.Messages;

        // For example (Error, "opened"), in the order the transitions were logged.
        public IReadOnlyList<(LogLevel Level, string Transition)> CircuitLog =>
            _logs.Entries
                .Where(entry => entry.Message.StartsWith("Circuit "))
                .Select(entry => (entry.Level, entry.Message.Split(' ')[1]))
                .ToArray();

        public void Respond(HttpStatusCode statusCode) =>
            Respond((_, _) => Task.FromResult(statusCode));

        // The first argument is the number of the request, starting at 1.
        public void Respond(Func<int, CancellationToken, Task<HttpStatusCode>> respond) =>
            _handler.Respond = respond;

        public Task<HttpStatusCode> GetAsync(string url = Url) =>
            SendAsync(HttpMethod.Get, url);

        public Task<HttpStatusCode> PostAsync(string url = Url) =>
            SendAsync(HttpMethod.Post, url);

        public async Task<HttpStatusCode> SendAsync(
            HttpMethod method,
            string url = Url,
            CancellationToken cancellationToken = default)
        {
            using var request = new HttpRequestMessage(method, url);
            using var response = await _client.SendAsync(request, cancellationToken);
            return response.StatusCode;
        }

        public async Task OpenCircuitAsync(string url = Url)
        {
            for (var i = 0; i < MinimumThroughput; i++)
                Assert.Equal(HttpStatusCode.ServiceUnavailable, await PostAsync(url));
        }

        public void Dispose()
        {
            _client.Dispose();
            _provider.Dispose();
            _logs.Dispose();
        }
    }

    // Answers 503 until told otherwise.
    private sealed class ScriptedHandler : HttpMessageHandler
    {
        private int _requestCount;

        public int RequestCount => Volatile.Read(ref _requestCount);

        public Func<int, CancellationToken, Task<HttpStatusCode>> Respond { get; set; } =
            (_, _) => Task.FromResult(HttpStatusCode.ServiceUnavailable);

        public TimeSpan? RetryAfter { get; set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var response = new HttpResponseMessage(await Respond(
                Interlocked.Increment(ref _requestCount),
                cancellationToken));

            if (RetryAfter is { } delay)
                response.Headers.RetryAfter = new RetryConditionHeaderValue(delay);

            return response;
        }
    }

    // The current time moves only when told to. Timers are real, but can run faster.
    private sealed class FakeTimeProvider(int timerSpeed) : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 12, 31, 12, 0, 0, TimeSpan.Zero);

        public void Advance(TimeSpan by) => _now += by;

        public override DateTimeOffset GetUtcNow() => _now;

        public override ITimer CreateTimer(
            TimerCallback callback,
            object? state,
            TimeSpan dueTime,
            TimeSpan period) =>
            new ScaledTimer(
                base.CreateTimer(callback, state, Scale(dueTime), period),
                Scale);

        private TimeSpan Scale(TimeSpan dueTime) =>
            dueTime == Timeout.InfiniteTimeSpan ? dueTime : dueTime / timerSpeed;

        // Polly starts its timeouts by changing an existing timer, so that is scaled too.
        private sealed class ScaledTimer(
            ITimer timer,
            Func<TimeSpan, TimeSpan> scale) : ITimer
        {
            public bool Change(TimeSpan dueTime, TimeSpan period) =>
                timer.Change(scale(dueTime), period);

            public void Dispose() => timer.Dispose();

            public ValueTask DisposeAsync() => timer.DisposeAsync();
        }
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
        private readonly ConcurrentQueue<(LogLevel Level, string Message)> _entries = new();

        public IEnumerable<(LogLevel Level, string Message)> Entries => _entries;

        public IEnumerable<string> Messages => _entries.Select(entry => entry.Message);

        public ILogger CreateLogger(string categoryName) =>
            new CapturingLogger(_entries);

        public void Dispose()
        {
        }

        private sealed class CapturingLogger(
            ConcurrentQueue<(LogLevel Level, string Message)> entries) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) =>
                logLevel >= LogLevel.Information;

            public void Log<TState>(
                LogLevel logLevel,
                EventId eventId,
                TState state,
                Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                if (IsEnabled(logLevel))
                {
                    entries.Enqueue((logLevel, formatter(state, exception)));
                }
            }
        }
    }
}
