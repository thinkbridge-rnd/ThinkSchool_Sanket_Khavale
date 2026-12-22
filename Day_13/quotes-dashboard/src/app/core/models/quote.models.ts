/**
 * TypeScript shapes for the QuotesApi quote endpoints.
 *
 * Source of truth (backend, not modified):
 *   Day_3/QuotesApi/Contracts/QuoteContracts.cs   -> QuoteResponse, QuotePageResponse
 *   Day_3/QuotesApi/Endpoints/QuoteEndpointExtensions.cs -> GET /api/quotes
 *
 * ASP.NET Core serialises C# PascalCase properties as camelCase JSON,
 * so `LikeCount` arrives as `likeCount`. The names below must match the
 * JSON exactly; renaming one here would silently produce `undefined`.
 */

/** One quote, as returned inside `items`. Mirrors C# `QuoteResponse`. */
export interface QuoteResponse {
  id: number;
  author: string;
  text: string;
  likeCount: number;
  /** Always false for anonymous requests; the backend fills it from the bearer token's `sub`. */
  isLikedByCurrentUser: boolean;
}

/** One page of quotes. Mirrors C# `QuotePageResponse`. */
export interface QuotePageResponse {
  items: QuoteResponse[];
  /** Echo of the requested page (1-based). A page past the end returns 200 with `items: []`. */
  page: number;
  /** Echo of the requested page size (backend accepts 1..100). */
  size: number;
  /** Total quotes on the server, not the number on this page. */
  totalCount: number;
}

/**
 * GET /api/quotes/{id}/like-status -> 200. Mirrors C# `QuoteLikeStatus(int LikeCount, bool IsLikedByCurrentUser)`
 * in Day_3/QuotesApi/Abstractions/IQuoteLikeService.cs.
 */
export interface QuoteLikeStatus {
  likeCount: number;
  isLikedByCurrentUser: boolean;
}

/**
 * PUT and DELETE /api/quotes/{id}/like -> 200 `{ message }` (an anonymous object in
 * QuoteEndpointExtensions.cs). Both are idempotent: liking twice answers
 * "Quote already liked.", unliking twice "Quote was not liked.".
 */
export interface LikeActionResponse {
  message: string;
}

/** Query parameters accepted by GET /api/quotes. Both are optional on the server (defaults 1 and 20). */
export interface QuotePageQuery {
  page: number;
  size: number;
}

/**
 * POST /api/quotes request body. Mirrors C# `CreateQuoteRequest` in
 * Day_3/QuotesApi/Contracts/QuoteContracts.cs. Exactly these two properties:
 * the owner comes from the token's `sub` claim, never from the body.
 * The response is 201 with a `QuoteResponse`.
 */
export interface CreateQuoteRequest {
  author: string;
  text: string;
}

/**
 * RFC 9110 problem details returned by `Results.ValidationProblem(...)`,
 * e.g. GET /api/quotes?size=0 -> 400 application/problem+json.
 */
export interface ValidationProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  errors?: Record<string, string[]>;
  traceId?: string;
}
