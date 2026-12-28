import { HttpClient, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  AddCollectionItemRequest,
  CollectionExportJobResponse,
  CollectionResponse,
  CreateCollectionExportResponse,
  CreateCollectionRequest,
} from '../../../core/models/collection.models';

/**
 * Thin HTTP wrapper around the QuotesApi collection and export endpoints. It holds no state.
 *
 * All of them need a signed-in user; authInterceptor attaches the token. The backend has
 * no endpoint that lists or reads collections. It answers 404 for other users' data.
 */
@Injectable({ providedIn: 'root' })
export class CollectionsApiService {
  private readonly http = inject(HttpClient);

  /** POST /api/collections -> 201 with the new, empty collection. */
  create(name: string): Observable<CollectionResponse> {
    const body: CreateCollectionRequest = { name };
    return this.http.post<CollectionResponse>('/api/collections', body);
  }

  /** POST /api/collections/{id}/items -> 200 with the whole collection. */
  addQuote(collectionId: number, quoteId: number): Observable<CollectionResponse> {
    const body: AddCollectionItemRequest = { quoteId };
    return this.http.post<CollectionResponse>(`/api/collections/${collectionId}/items`, body);
  }

  /** DELETE /api/collections/{id}/items/{quoteId} -> 204 without a body. */
  removeQuote(collectionId: number, quoteId: number): Observable<void> {
    return this.http.delete<void>(`/api/collections/${collectionId}/items/${quoteId}`);
  }

  /** POST /api/collections/{id}/exports -> 202. Every call starts a new job. */
  requestExport(collectionId: number): Observable<CreateCollectionExportResponse> {
    return this.http.post<CreateCollectionExportResponse>(
      `/api/collections/${collectionId}/exports`,
      null,
    );
  }

  /** GET /api/jobs/{jobId}. Jobs live in the API's memory: 404 after it restarts. */
  getExportJob(jobId: string): Observable<CollectionExportJobResponse> {
    return this.http.get<CollectionExportJobResponse>(this.jobUrl(jobId));
  }

  /** GET /api/jobs/{jobId}/download -> the CSV, with its name in Content-Disposition. */
  downloadExport(jobId: string): Observable<HttpResponse<Blob>> {
    return this.http.get(`${this.jobUrl(jobId)}/download`, {
      observe: 'response',
      responseType: 'blob',
    });
  }

  private jobUrl(jobId: string): string {
    return `/api/jobs/${encodeURIComponent(jobId)}`;
  }
}
