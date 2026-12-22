import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { LikeActionResponse, QuoteLikeStatus } from '../../../core/models/quote.models';

/**
 * Thin HTTP wrapper around the real QuotesApi like endpoints.
 *
 * All three require authentication (`RequireAuthorization()` on the backend).
 * This service does not attach tokens itself: authInterceptor does, and only
 * for same-origin /api/ URLs. Callers must not call it while anonymous
 * (QuotesStore.toggleLike checks that first).
 *
 * Backend answers (Day_3/QuotesApi/Endpoints/QuoteEndpointExtensions.cs):
 *  200 success | 401 no/invalid token | 403 token user is not a known integer user | 404 quote not found
 */
@Injectable({ providedIn: 'root' })
export class QuoteLikesApiService {
  private readonly http = inject(HttpClient);

  /** PUT /api/quotes/{id}/like (no request body). */
  like(quoteId: number): Observable<LikeActionResponse> {
    return this.http.put<LikeActionResponse>(this.likeUrl(quoteId), null);
  }

  /** DELETE /api/quotes/{id}/like */
  unlike(quoteId: number): Observable<LikeActionResponse> {
    return this.http.delete<LikeActionResponse>(this.likeUrl(quoteId));
  }

  /** GET /api/quotes/{id}/like-status */
  likeStatus(quoteId: number): Observable<QuoteLikeStatus> {
    return this.http.get<QuoteLikeStatus>(`/api/quotes/${quoteId}/like-status`);
  }

  private likeUrl(quoteId: number): string {
    return `/api/quotes/${quoteId}/like`;
  }
}
