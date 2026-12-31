using System.Net;
using System.Threading.RateLimiting;
using Microsoft.Extensions.Http.Resilience;
using Polly;
using Polly.Timeout;

namespace QuotesApi.Infrastructure;

public static class HttpResilienceExtensions
{
    public const string ResilientClientName = "quotes-api";

    public static IServiceCollection AddResilientHttpClient(
        this IServiceCollection services)
    {
        services.AddHttpClient(ResilientClientName)
            .AddResilienceHandler("default", ConfigurePipeline)
            // Each scheme + host + port gets its own pipeline, so failures of one
            // dependency cannot open the circuit for another (such as Entra ID).
            .SelectPipelineByAuthority();

        return services;
    }

    // Strategies run in the order they are added: the first one is the outermost.
    private static void ConfigurePipeline(
        ResiliencePipelineBuilder<HttpResponseMessage> pipeline,
        ResilienceHandlerContext context)
    {
        var logger = context.ServiceProvider
            .GetRequiredService<ILoggerFactory>()
            .CreateLogger("QuotesApi.HttpResilience");
        var authority = context.InstanceName;

        // Null means system time. Tests register their own clock.
        pipeline.TimeProvider = context.ServiceProvider.GetService<TimeProvider>();

        // 1. Bulkhead. It is outside the circuit breaker, so rejected calls are
        //    not counted as failures of the dependency.
        pipeline.AddRateLimiter(new HttpRateLimiterStrategyOptions
        {
            DefaultRateLimiterOptions = new ConcurrencyLimiterOptions
            {
                PermitLimit = 20,
                QueueLimit = 0
            },
            OnRejected = _ =>
            {
                logger.LogWarning(
                    "Bulkhead full for {Authority}. HTTP request rejected",
                    authority);

                return ValueTask.CompletedTask;
            }
        });

        // 2. Circuit breaker. It is outside retry, so it counts whole operations.
        pipeline.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
        {
            FailureRatio = 0.5,
            SamplingDuration = TimeSpan.FromSeconds(60),
            MinimumThroughput = 4,
            BreakDuration = TimeSpan.FromSeconds(30),
            ShouldHandle = args => ValueTask.FromResult(IsTransientFailure(args.Outcome)),
            OnOpened = args =>
            {
                logger.LogError(
                    "Circuit opened for {Authority} for {BreakDuration} because of {Failure}",
                    authority,
                    args.BreakDuration,
                    DescribeFailure(args.Outcome));

                return ValueTask.CompletedTask;
            },
            OnHalfOpened = _ =>
            {
                logger.LogWarning(
                    "Circuit half-opened for {Authority}. Sending a trial request",
                    authority);

                return ValueTask.CompletedTask;
            },
            OnClosed = _ =>
            {
                logger.LogInformation(
                    "Circuit closed for {Authority}. Requests flow normally",
                    authority);

                return ValueTask.CompletedTask;
            }
        });

        // 3. Overall timeout. It is inside the circuit breaker, which would
        //    otherwise see a cancellation and never open for a hanging dependency.
        pipeline.AddTimeout(TimeSpan.FromSeconds(10));

        // 4. Retry.
        var retry = new HttpRetryStrategyOptions
        {
            MaxRetryAttempts = 3,
            Delay = TimeSpan.FromMilliseconds(500),
            BackoffType = DelayBackoffType.Exponential,
            UseJitter = true,
            ShouldHandle = args => ValueTask.FromResult(IsTransientFailure(args.Outcome)),
            OnRetry = args =>
            {
                logger.LogWarning(
                    "Retrying HTTP request. Attempt {AttemptNumber} after {RetryDelay} because of {Failure}",
                    args.AttemptNumber,
                    args.RetryDelay,
                    DescribeFailure(args.Outcome));

                return ValueTask.CompletedTask;
            }
        };
        // Wraps ShouldHandle, so it must be called after ShouldHandle is set.
        retry.DisableForUnsafeHttpMethods();
        pipeline.AddRetry(retry);

        // 5. Timeout of each attempt.
        pipeline.AddTimeout(TimeSpan.FromSeconds(2));
    }

    // Shared by retry and circuit breaker.
    private static bool IsTransientFailure(Outcome<HttpResponseMessage> outcome) =>
        outcome.Exception is HttpRequestException or TimeoutRejectedException ||
        outcome.Result?.StatusCode is HttpStatusCode.RequestTimeout
            or HttpStatusCode.TooManyRequests
            or >= HttpStatusCode.InternalServerError;

    private static string DescribeFailure(Outcome<HttpResponseMessage> outcome) =>
        outcome.Exception?.Message ?? $"HTTP {(int?)outcome.Result?.StatusCode}";
}
