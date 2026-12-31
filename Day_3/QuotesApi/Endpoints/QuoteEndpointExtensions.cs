
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Logging;
using System.Security.Claims;
using QuotesApi.Contracts;
using QuotesApi.Models;
using QuotesApi.Repositories;
using System.Diagnostics;
using QuotesApi.Abstractions;
using QuotesApi.Services;
using MediatR;
using QuotesApi.Features.Quotes.Commands;
using QuotesApi.Performance;

namespace QuotesApi.Endpoints;

public static class QuoteEndpointExtensions
{
    private static readonly ActivitySource ActivitySource =
    new("QuotesApi");

    public static WebApplication MapQuoteEndpoints(this WebApplication app)
    {
        var quotes = app.MapGroup("/api/quotes").WithTags("Quotes");

        quotes.MapGet("/performance/slow-authors", async (
            IPerformanceService performanceService,
            CancellationToken cancellationToken) =>
        {
            var result = await performanceService.GetSlowAuthorsAsync(
                cancellationToken);

            return Results.Ok(result);
        })
        .AllowAnonymous();

        quotes.MapGet("/performance/optimise-authors", async (
            IPerformanceService performanceService,
            CancellationToken cancellationToken) =>
        {
            var result = await performanceService.GetPerformanceQuotesAsync(
                cancellationToken);

            return Results.Ok(result);
        })
        .AllowAnonymous();

        // quotes.MapGet("", async Task<Results<Ok<QuotePageResponse>, ValidationProblem>> (
        //     int? page,
        //     int? size,
        //     ClaimsPrincipal user,
        //     IQuoteRepository repository,
        //     ILoggerFactory loggerFactory,
        //     CancellationToken cancellationToken) =>
        quotes.MapGet("", async Task<Results<Ok<QuotePageResponse>, ValidationProblem>> (
            int? page,
            int? size,
            ClaimsPrincipal user,
            QuotePageCacheService cacheService,
            IQuoteLikeRepository quoteLikeRepository,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");
            var currentPage = page ?? 1;
            var pageSize = size ?? 20;

            logger.LogInformation(
                "Fetching quotes page {Page} with size {PageSize}",
                currentPage, pageSize);

            var errors = new Dictionary<string, string[]>();

            if (currentPage < 1)
                errors["page"] = ["Page must be greater than zero."];

            if (pageSize is < 1 or > 100)
                errors["size"] = ["Size must be between 1 and 100."];

            if (errors.Count > 0)
            {
                logger.LogWarning("Invalid quote pagination parameters");
                return TypedResults.ValidationProblem(errors);
            }

            using var activity = ActivitySource.StartActivity("quotes.fetch-page");

            activity?.SetTag("quotes.page", currentPage);
            activity?.SetTag("quotes.page_size", pageSize);

            var currentUserId = GetAuthenticatedUserId(user);
            // var result = await repository.GetPageAsync(
            //     currentPage, pageSize, currentUserId, cancellationToken);

            // Public quote data comes from HybridCache.
            var result = await cacheService.GetPageAsync(
                currentPage,
                pageSize,
                cancellationToken);

            // User-specific like information is fetched separately.
            IReadOnlySet<int> likedQuoteIds = currentUserId.HasValue
                ? await quoteLikeRepository.GetLikedQuoteIdsAsync(
                    currentUserId.Value,
                    result.Items.Select(quote => quote.Id).ToArray(),
                    cancellationToken)
                : new HashSet<int>();

            activity?.SetTag("quotes.total_count", result.TotalCount);
            activity?.SetTag("quotes.returned_count", result.Items.Count);

            // Reconstruct the existing API response.
            var response = new QuotePageResponse(
                result.Items.Select(quote => new QuoteResponse(
                    quote.Id,
                    quote.Author,
                    quote.Text,
                    quote.LikeCount,
                    likedQuoteIds.Contains(quote.Id)
                )).ToArray(),
                result.Page,
                result.Size,
                result.TotalCount);

            logger.LogInformation(
                "Retrieved {QuoteCount} quotes from {TotalCount} total quotes",
                result.Items.Count, result.TotalCount);

            return TypedResults.Ok(response);
        })
        .WithName("GetQuotes")
        .WithSummary("Get a page of quotes")
        .Produces<QuotePageResponse>();

        quotes.MapPut("/{id:int}",
            async Task<Results<NoContent, NotFound, ValidationProblem>> (
                int id,
                UpdateQuoteRequest request,
                IQuoteRepository repository,
                ILoggerFactory loggerFactory,
                QuotePageCacheService cacheService,
                CancellationToken cancellationToken) =>
            {
                var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");

                logger.LogInformation("Updating quote {QuoteId}", id);

                var result = await repository.UpdateAuthorAsync(
                    id, request.Author, cancellationToken);

                if (result is null)
                {
                    logger.LogWarning("Quote {QuoteId} was not found for update", id);
                    return TypedResults.NotFound();
                }

                if (!result.IsSuccess)
                {
                    logger.LogWarning(
                        "Quote {QuoteId} update validation failed: {Error}",
                        id, result.Error);

                    return ToValidationProblem(result.Error!);
                }

                try
                {
                    await cacheService.InvalidateAsync(CancellationToken.None);
                }
                catch (Exception ex)
                {
                    logger.LogError(
                        ex,
                        "Quote {QuoteId} was updated, but cache invalidation failed",
                        id);
                }

                logger.LogInformation("Quote {QuoteId} updated successfully", id);
                return TypedResults.NoContent();
            })
        .WithName("UpdateQuote")
        .WithSummary("Update a quote's author by ID (Text cannot be changed)")
        .RequireAuthorization("can-edit-quotes");

        // quotes.MapPost("", async (
        //     CreateQuoteRequest request,
        //     ClaimsPrincipal user,
        //     IQuoteRepository repository,
        //     ILoggerFactory loggerFactory,
        //     CancellationToken cancellationToken,
        //     IClock clock) =>
        quotes.MapPost("", async (
            CreateQuoteRequest request,
            ClaimsPrincipal user,
            ISender sender,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");
            var ownerIdValue = user.FindFirst("sub")?.Value;

            if (!int.TryParse(ownerIdValue, out var ownerId) || ownerId <= 0)
            {
                logger.LogWarning("Quote creation denied because subject claim is missing or invalid");
                return Results.Forbid();
            }

            logger.LogInformation(
                "Creating quote for user {UserId}", ownerId);

            // var result = Quote.Create(request.Author, request.Text, ownerId, clock.UtcNow);

            // if (!result.IsSuccess)
            // {
            //     logger.LogWarning(
            //         "Quote creation validation failed for user {UserId}: {Error}",
            //         ownerId, result.Error);

            //     return ToValidationProblem(result.Error!);
            // }

            // var quote = await repository.CreateAsync(result.Value, cancellationToken);
            var result = await sender.Send(
                new CreateQuoteCommand(
                    request.Author,
                    request.Text,
                    ownerId),
                cancellationToken);
            if (!result.IsSuccess)
            {
                return ToValidationProblem(result.Error!);
            }
            var quote = result.Value;
            var response = ToResponse(quote);
            return Results.Created(
                $"/api/quotes/{quote.Id}",
                response);
        })
        .WithName("CreateQuote")
        .WithSummary("Create a quote")
        .ProducesValidationProblem()
        .RequireAuthorization("can-edit-quotes");

        quotes.MapGet("/{id:int}", async Task<Results<Ok<QuoteResponse>, NotFound>> (
            int id,
            ClaimsPrincipal user,
            IQuoteRepository repository,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");

            logger.LogInformation("Fetching quote {QuoteId}", id);

            var quote = await repository.GetReadByIdAsync(
                id,
                GetAuthenticatedUserId(user),
                cancellationToken);

            if (quote is null)
            {
                logger.LogWarning("Quote {QuoteId} not found", id);
                return TypedResults.NotFound();
            }

            logger.LogInformation("Retrieved quote {QuoteId}", id);
            return TypedResults.Ok(ToResponse(quote));
        })
        .WithName("GetQuoteById")
        .WithSummary("Get a quote by ID");

        quotes.MapDelete("/{id:int}", async (
            int id,
            IQuoteRepository repository,
            IAuthorizationService authorizationService,
            ClaimsPrincipal user,
            QuotePageCacheService cacheService,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");

            logger.LogInformation("Attempting to delete quote {QuoteId}", id);

            var quote = await repository.GetByIdAsync(id, cancellationToken);

            if (quote is null)
            {
                logger.LogWarning("Quote {QuoteId} not found for deletion", id);
                return Results.NotFound();
            }

            var authorizationResult = await authorizationService.AuthorizeAsync(
                user, quote, "can-delete-own-quote");

            if (!authorizationResult.Succeeded)
            {
                logger.LogWarning(
                    "User {UserId} is not authorized to delete quote {QuoteId}",
                    user.FindFirst("sub")?.Value ?? "unknown", id);

                return Results.Forbid();
            }

            var deleted = await repository.DeleteAsync(id, cancellationToken);

            if (!deleted)
            {
                logger.LogWarning("Quote {QuoteId} could not be deleted", id);
                return Results.NotFound();
            }
            try
            {
                await cacheService.InvalidateAsync(CancellationToken.None);
            }
            catch (Exception ex)
            {
                logger.LogError(
                    ex,
                    "Quote {QuoteId} was deleted, but cache invalidation failed",
                    quote.Id);
            }

            logger.LogInformation("Quote {QuoteId} deleted successfully", id);
            return Results.NoContent();
        })
        .WithName("DeleteQuote")
        .WithSummary("Soft-delete your own quote")
        .RequireAuthorization("can-edit-quotes");

        quotes.MapPut("/{id:int}/like", async (
            int id,
            ClaimsPrincipal user,
            IQuoteLikeService likeService,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;

            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();

            try
            {
                var added = await likeService.LikeAsync(
                    id, userId, cancellationToken);

                return Results.Ok(new
                {
                    message = added ? "Quote liked successfully." : "Quote already liked."
                });
            }
            catch (KeyNotFoundException)
            {
                return Results.NotFound();
            }
            catch (UnauthorizedAccessException)
            {
                return Results.Forbid();
            }
        })
        .WithName("LikeQuote")
        .WithSummary("Like a quote")
        .RequireAuthorization();

        quotes.MapDelete("/{id:int}/like", async (
            int id,
            ClaimsPrincipal user,
            IQuoteLikeService likeService,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;

            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();

            try
            {
                var removed = await likeService.UnlikeAsync(
                    id, userId, cancellationToken);

                return Results.Ok(new
                {
                    message = removed ? "Like removed successfully." : "Quote was not liked."
                });
            }
            catch (KeyNotFoundException)
            {
                return Results.NotFound();
            }
            catch (UnauthorizedAccessException)
            {
                return Results.Forbid();
            }
        })
        .WithName("UnlikeQuote")
        .WithSummary("Unlike a quote")
        .RequireAuthorization();

        quotes.MapGet("/{id:int}/like-status", async (
            int id,
            ClaimsPrincipal user,
            IQuoteLikeService likeService,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;

            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();

            try
            {
                var status = await likeService.GetStatusAsync(
                    id, userId, cancellationToken);

                if (status is null)
                    return Results.NotFound();

                return Results.Ok(status);
            }
            catch (UnauthorizedAccessException)
            {
                return Results.Forbid();
            }
        })
        .WithName("GetQuoteLikeStatus")
        .WithSummary("Get quote like count and current user's like status")
        .RequireAuthorization();

        quotes.MapGet("/compare-readers", async (
            int? page,
            int? size,
            ClaimsPrincipal user,
            IQuoteRepository efRepository,
            IDapperQuoteRepository dapperRepository,
            CancellationToken cancellationToken) =>
        {
            var currentPage = page ?? 1;
            var pageSize = size ?? 20;

            if (currentPage < 1 || pageSize is < 1 or > 100)
                return Results.BadRequest("Invalid pagination parameters.");

            var currentUserId = GetAuthenticatedUserId(user);

            var efResult = await efRepository.GetPageAsync(
                currentPage, pageSize, currentUserId, cancellationToken);

            var dapperResult = await dapperRepository.GetPageAsync(
                currentPage, pageSize, currentUserId, cancellationToken);

            var itemsMatch = efResult.Items.SequenceEqual(dapperResult.Items);

            var totalCountMatch =
                efResult.TotalCount == dapperResult.TotalCount;

            return Results.Ok(new
            {
                EfCore = new
                {
                    efResult.TotalCount,
                    ReturnedCount = efResult.Items.Count
                },
                Dapper = new
                {
                    dapperResult.TotalCount,
                    ReturnedCount = dapperResult.Items.Count
                },
                ItemsMatch = itemsMatch,
                TotalCountMatch = totalCountMatch
            });
        });

        quotes.MapGet("/benchmark", async (
            int? page,
            int? size,
            int? iterations,
            ClaimsPrincipal user,
            QuoteReadBenchmark benchmark,
            CancellationToken cancellationToken) =>
        {
            var currentPage = page ?? 1;
            var pageSize = size ?? 20;
            var runCount = iterations ?? 20;

            if (currentPage < 1 || pageSize is < 1 or > 100 ||
                runCount is < 1 or > 100)
            {
                return Results.BadRequest("Invalid benchmark parameters.");
            }

            var currentUserId = GetAuthenticatedUserId(user);
            app.Logger.LogInformation(
                "Benchmark authentication: IsAuthenticated={IsAuthenticated}, Subject={Subject}, CurrentUserId={CurrentUserId}",
                user.Identity?.IsAuthenticated,
                user.FindFirst("sub")?.Value,
                currentUserId);

            var result = await benchmark.RunAsync(
                currentPage,
                pageSize,
                currentUserId,
                runCount,
                cancellationToken);

            return Results.Ok(result);
        })
        .WithName("BenchmarkQuoteReaders")
        .WithSummary("Compare EF Core and Dapper quote read performance");

        return app;
    }

    private static int? GetAuthenticatedUserId(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true &&
        int.TryParse(user.FindFirst("sub")?.Value, out var userId) &&
        userId > 0
            ? userId
            : null;

    private static QuoteResponse ToResponse(Quote quote) =>
        new(quote.Id, quote.Author, quote.Text, 0, false);

    private static QuoteResponse ToResponse(QuoteReadModel quote) =>
        new(
            quote.Id,
            quote.Author,
            quote.Text,
            quote.LikeCount,
            quote.IsLikedByCurrentUser);

    private static ValidationProblem ToValidationProblem(DomainError error) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]>
        {
            [error.Field] = [error.Message]
        });
}

/*
quotes.MapGet("", async Task<Results<Ok<QuotePageResponse>, ValidationProblem>> (
            int? page,
            int? size,
            ClaimsPrincipal user,
            ISender sender,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var logger = loggerFactory.CreateLogger("QuotesApi.QuoteEndpoints");
            var currentPage = page ?? 1;
            var pageSize = size ?? 20;

            logger.LogInformation(
                "Fetching quotes page {Page} with size {PageSize}",
                currentPage, pageSize);

            var errors = new Dictionary<string, string[]>();

            if (currentPage < 1)
                errors["page"] = ["Page must be greater than zero."];

            if (pageSize is < 1 or > 100)
                errors["size"] = ["Size must be between 1 and 100."];

            if (errors.Count > 0)
            {
                logger.LogWarning("Invalid quote pagination parameters");
                return TypedResults.ValidationProblem(errors);
            }

            using var activity = ActivitySource.StartActivity("quotes.fetch-page");

            activity?.SetTag("quotes.page", currentPage);
            activity?.SetTag("quotes.page_size", pageSize);

            var currentUserId = GetAuthenticatedUserId(user);
            // var result = await repository.GetPageAsync(
            //     currentPage, pageSize, currentUserId, cancellationToken);
            var result = await sender.Send(
                new GetQuotesQuery(currentPage, pageSize, currentUserId), cancellationToken
            );

            activity?.SetTag("quotes.total_count", result.TotalCount);
            // activity?.SetTag("quotes.returned_count", result.Items.Count());
            activity?.SetTag("quotes.returned_count", result.Items.Count);

            var response = new QuotePageResponse(
                result.Items.Select(ToResponse).ToArray(),
                currentPage, pageSize, result.TotalCount);

            logger.LogInformation(
                "Retrieved {QuoteCount} quotes from {TotalCount} total quotes",
                result.Items.Count(), result.TotalCount);

            return TypedResults.Ok(response);
        })
        .WithName("GetQuotes")
        .WithSummary("Get a page of quotes")
        .Produces<QuotePageResponse>();
        */