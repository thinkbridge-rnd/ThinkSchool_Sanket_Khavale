using System.Security.Claims;
using QuotesApi.BackgroundJobs;
using QuotesApi.Contracts;
using QuotesApi.Repositories;

namespace QuotesApi.Endpoints;

public static class CollectionExportEndpointExtensions
{
    public static WebApplication MapCollectionExportEndpoints(this WebApplication app)
    {
        var collections = app.MapGroup("/api/collections")
            .WithTags("Collection Exports");
        // Request an asynchronous CSV export.
        collections.MapPost("/{id:int}/exports", async (
            int id,
            ClaimsPrincipal user,
            ICollectionRepository collectionRepository,
            ICollectionExportQueue queue,
            ICollectionExportJobStore jobStore,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();
            var collection = await collectionRepository.GetByIdAsync(
                id, cancellationToken);
            // Don't reveal whether another user's collection exists.
            if (collection is null || collection.OwnerId != userId)
                return Results.NotFound();
            var jobId = Guid.NewGuid();
            var job = new CollectionExportJob(
                jobId,
                collection.Id,
                userId);
            var state = new CollectionExportJobState(
                jobId,
                collection.Id,
                userId,
                CollectionExportStatus.Pending,
                DateTimeOffset.UtcNow,
                null,
                null,
                null);
            if (!jobStore.TryAdd(state))
                return Results.Conflict();
            if (!queue.TryEnqueue(job))
            {
                jobStore.TryRemovePending(jobId);
                return Results.Problem(
                    title: "Export queue is full",
                    detail: "Please try again later.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            return Results.Accepted(
                $"/api/jobs/{jobId}",
                new CreateCollectionExportResponse(jobId, "Pending"));
        })
        .WithName("RequestCollectionExport")
        .WithSummary("Request an asynchronous CSV export of a collection")
        .RequireAuthorization("can-edit-quotes");

        var jobs = app.MapGroup("/api/jobs")
            .WithTags("Collection Exports")
            .RequireAuthorization("can-edit-quotes");

        // Check export job status.
        jobs.MapGet("/{jobId:guid}", (
            Guid jobId,
            ClaimsPrincipal user,
            ICollectionExportJobStore jobStore) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();
            var state = jobStore.Get(jobId);
            if (state is null || state.OwnerId != userId)
                return Results.NotFound();
            return Results.Ok(new CollectionExportJobResponse(
                state.JobId,
                state.CollectionId,
                state.Status.ToString(),
                state.CreatedAt,
                state.StartedAt,
                state.CompletedAt,
                state.ErrorMessage));
        })
        .WithName("GetCollectionExportStatus")
        .WithSummary("Get the status of a collection export");

        // Download completed CSV.
        jobs.MapGet("/{jobId:guid}/download", (
            Guid jobId,
            ClaimsPrincipal user,
            ICollectionExportJobStore jobStore) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();
            var state = jobStore.Get(jobId);
            if (state is null || state.OwnerId != userId)
                return Results.NotFound();
            if (state.Status != CollectionExportStatus.Completed)
            {
                return Results.Conflict(new
                {
                    status = state.Status.ToString(),
                    message = "The export is not ready for download."
                });
            }
            var fileContent = jobStore.GetFileContent(jobId);
            if (fileContent is null)
                return Results.StatusCode(StatusCodes.Status410Gone);
            return Results.File(
                fileContent,
                "text/csv; charset=utf-8",
                $"collection-{state.CollectionId}-export.csv");
        })
        .WithName("DownloadCollectionExport")
        .WithSummary("Download a completed collection CSV export");

        return app;
    }
}