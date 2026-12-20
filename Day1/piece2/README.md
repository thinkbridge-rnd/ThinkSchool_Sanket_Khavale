
# Day 1 – Collection Aggregate (Piece 2)

## Aggregate

Collection is the aggregate root. All collection item changes happen through its methods.

CollectionItem is an immutable value object containing QuoteId and AddedAt.

## Invariants Enforced by the Aggregate

1. Collection name cannot be empty or whitespace.
2. Collection name must contain between 3 and 80 characters.
3. A collection cannot contain more than 50 items.
4. Duplicate QuoteIds are not allowed.
5. Owner ID and Quote ID must be positive integers.

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/collections` | Create collection |
| POST | `/api/collections/{id}/items` | Add quote |
| DELETE | `/api/collections/{id}/items/{quoteId}` | Remove quote |

## Duplicate QuoteId Verification

**Collection created:**
- Name: My Favorites
- ID: 1
- Owner ID: 1
- Result: 201 Created

**First quote addition:**
- Quote ID: 42
- Result: 200 OK

**Second addition of the same quote:**
- Quote ID: 42
- Result: 400 Bad Request

**Content-Type:** `application/problem+json`

**Response:**

```json
{
  "title": "Invalid collection operation.",
  "status": 400,
  "detail": "Quote already exists in the collection.",
  "instance": "/api/collections/1/items"
}
```

The aggregate rejected the duplicate QuoteId and returned HTTP 400 ProblemDetails.

## Run Automated Tests

```powershell
dotnet test .\QuotesApi.Tests\QuotesApi.Tests.csproj
```
