import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { QuotePageQuery, QuotePageResponse } from '../../../core/models/quote.models';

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
}
