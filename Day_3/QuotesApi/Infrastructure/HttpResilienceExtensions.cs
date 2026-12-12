using Microsoft.Extensions.Http.Resilience;
using Polly;

namespace QuotesApi.Infrastructure;

public static class HttpResilienceExtensions
{
    public const string ResilientClientName = "quotes-api";

    public static IServiceCollection AddResilientHttpClient(
        this IServiceCollection services)
    {
        services.AddHttpClient(ResilientClientName)
            .AddResilienceHandler("default", (pipeline, context) =>
            {
                var logger = context.ServiceProvider
                    .GetRequiredService<ILoggerFactory>()
                    .CreateLogger("QuotesApi.HttpResilience");

                pipeline.AddTimeout(TimeSpan.FromSeconds(10));
                pipeline.AddRetry(new HttpRetryStrategyOptions
                {
                    MaxRetryAttempts = 3,
                    Delay = TimeSpan.FromSeconds(1),
                    BackoffType = DelayBackoffType.Exponential,
                    UseJitter = true,
                    OnRetry = args =>
                    {
                        var failure = args.Outcome.Exception?.Message
                            ?? $"HTTP {(int?)args.Outcome.Result?.StatusCode}";

                        logger.LogWarning(
                            "Retrying HTTP request. Attempt {AttemptNumber} after {RetryDelay} because of {Failure}",
                            args.AttemptNumber,
                            args.RetryDelay,
                            failure);

                        return ValueTask.CompletedTask;
                    }
                });
                pipeline.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
                {
                    FailureRatio = 0.5,
                    SamplingDuration = TimeSpan.FromSeconds(30),
                    MinimumThroughput = 4,
                    BreakDuration = TimeSpan.FromSeconds(30)
                });
            });

        return services;
    }
}
