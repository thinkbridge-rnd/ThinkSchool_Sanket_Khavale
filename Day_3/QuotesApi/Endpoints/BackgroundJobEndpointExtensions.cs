using QuotesApi.BackgroundJobs;

namespace QuotesApi.Endpoints;

// POST /api/background-jobs/demo
public static class BackgroundJobEndpointExtensions
{
    public static WebApplication MapBackgroundJobEndpoints(
        this WebApplication app)
    {
        var jobs = app.MapGroup("/api/background-jobs")
            .WithTags("Background-Jobs");

        jobs.MapPost("/demo", async (
            IBackgroundTaskQueue taskQueue,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("BackgroundJob");

            await taskQueue.QueueBackgroundWorkItemAsync(
                async jobCancellationToken =>
                {
                    logger.LogInformation("Demo background job started.");

                    await Task.Delay(
                        TimeSpan.FromSeconds(5),
                        jobCancellationToken);

                    logger.LogInformation("Demo background job completed.");
                },
                cancellationToken);

            return Results.Accepted();
        })
        .RequireAuthorization("can-edit-quotes");

        return app;
    }
}
