using Microsoft.AspNetCore.Http.HttpResults;
using QuotesApi.Contracts;
using QuotesApi.Models;
using QuotesApi.Repositories;
using QuotesApi.Abstractions;
using QuotesApi.Services;
using System.Security.Claims;
namespace QuotesApi.Endpoints;

public static class CollectionEndpointExtensions
{
    public static WebApplication MapCollectionEndpoints(this WebApplication app)
    {
        var collections = app.MapGroup("/api/collections")
            .WithTags("Collections");

        // Create collection
        collections.MapPost("", async (
            CreateCollectionRequest request,
            ClaimsPrincipal user,
            ICollectionRepository repository,
            ICollectionNameFormatter formatter,
            CancellationToken cancellationToken,
            IClock clock) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var ownerId) || ownerId <= 0)
                return Results.Forbid();
            var formattedName = formatter.Format(request.Name);
            var collection = new Collection(
                formattedName,
                ownerId,
                clock.UtcNow);
            await repository.AddAsync(collection, cancellationToken);
            return Results.Created(
                $"/api/collections/{collection.Id}",
                ToResponse(collection));
        })
        .RequireAuthorization("can-edit-quotes");

        // Add quote to collection
        collections.MapPost("/{id:int}/items", async (
            int id,
            ClaimsPrincipal user,
            AddCollectionItemRequest request,
            ICollectionRepository repository,
            CollectionItemService itemService,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();
            var collection = await repository.GetByIdAsync(id, cancellationToken);
            if (collection is null)
                return Results.NotFound();
            if (collection.OwnerId != userId)
                return Results.NotFound();
            itemService.AddItem(collection, request.QuoteId);
            await repository.UpdateAsync(collection, cancellationToken);
            return Results.Ok(ToResponse(collection));
        })
        .RequireAuthorization("can-edit-quotes");

        // Remove quote from collection
        collections.MapDelete("/{id:int}/items/{quoteId:int}", async (
            int id,
            int quoteId,
            ClaimsPrincipal user,
            ICollectionRepository repository,
            CollectionItemService itemService,
            CancellationToken cancellationToken) =>
        {
            var userIdValue = user.FindFirst("sub")?.Value;
            if (!int.TryParse(userIdValue, out var userId) || userId <= 0)
                return Results.Forbid();
            var collection = await repository.GetByIdAsync(id, cancellationToken);
            if (collection is null)
                return Results.NotFound();
            if (collection.OwnerId != userId)
                return Results.NotFound();
            itemService.RemoveItem(collection, quoteId);
            await repository.UpdateAsync(collection, cancellationToken);
            return Results.NoContent();
        })
        .RequireAuthorization("can-edit-quotes");

        return app;
    }

    private static CollectionResponse ToResponse(Collection collection) =>
        new(
            collection.Id,
            collection.Name,
            collection.OwnerId,
            collection.Items
                .Select(item => new CollectionItemResponse(item.QuoteId, item.AddedAt.UtcDateTime))
                .ToArray()
        );
}