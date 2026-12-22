import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  CreateQuoteRequest,
  QuotePageQuery,
  QuotePageResponse,
  QuoteResponse,
} from '../../../core/models/quote.models';

/**
 * Thin HTTP wrapper around the real QuotesApi quote endpoints.
 *
 * It only talks to the backend; it holds no state and knows nothing about
 * the UI. State (signals) will live in a separate store in Phase 4.
 */
@Injectable({ providedIn: 'root' })
export class QuotesApiService {
  // inject() replaces constructor injection: same DI container, less boilerplate.
  private readonly http = inject(HttpClient);

  // Relative URL: the dev server proxy (proxy.conf.json) forwards /api to http://localhost:5029.
  private readonly baseUrl = '/api/quotes';

  /** GET /api/quotes?page={page}&size={size} */
  getQuotes(query: QuotePageQuery): Observable<QuotePageResponse> {
    const params = new HttpParams()
      .set('page', query.page)
      .set('size', query.size);

    return this.http.get<QuotePageResponse>(this.baseUrl, { params });
  }

  /**
   * GET /api/quotes/{id} -> 200 QuoteResponse, or 404 when no quote has that id.
   * Anonymous access is allowed; with a bearer token the backend also fills
   * `isLikedByCurrentUser` for the signed-in user.
   */
  getQuoteById(id: number): Observable<QuoteResponse> {
    return this.http.get<QuoteResponse>(`${this.baseUrl}/${id}`);
  }

  /**
   * POST /api/quotes -> 201 QuoteResponse; 400 ValidationProblem; 401 without a
   * token; 403 when the token lacks the `quotes.write` scope or an integer `sub`.
   * The bearer token is attached by authInterceptor, like every other /api call.
   * The body is built here so no extra property can ever be sent.
   */
  createQuote(request: CreateQuoteRequest): Observable<QuoteResponse> {
    const body: CreateQuoteRequest = { author: request.author, text: request.text };
    return this.http.post<QuoteResponse>(this.baseUrl, body);
  }
}
