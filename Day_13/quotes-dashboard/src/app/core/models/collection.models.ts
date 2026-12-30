/**
 * TypeScript shapes for the QuotesApi collection and export endpoints.
 *
 * Source of truth (backend, not modified):
 *   Day_3/QuotesApi/Contracts/CollectionContracts.cs
 *   Day_3/QuotesApi/Endpoints/CollectionEndpointExtensions.cs
 *   Day_3/QuotesApi/Endpoints/CollectionExportEndpointExtensions.cs
 */

/** POST /api/collections body. The owner comes from the token, never from the body. */
export interface CreateCollectionRequest {
  /** Backend rule: 3..80 characters after trimming. */
  name: string;
}

/** POST /api/collections/{id}/items body. */
export interface AddCollectionItemRequest {
  quoteId: number;
}

export interface CollectionItemResponse {
  quoteId: number;
  addedAt: string;
}

/** Answer of "create" (201) and "add quote" (200): always the whole collection, without quote texts. */
export interface CollectionResponse {
  id: number;
  name: string;
  ownerId: number;
  items: CollectionItemResponse[];
}

export type ExportJobStatus = 'Pending' | 'Processing' | 'Completed' | 'Failed';

/** POST /api/collections/{id}/exports -> 202. */
export interface CreateCollectionExportResponse {
  jobId: string;
  status: ExportJobStatus;
}

/** GET /api/jobs/{jobId} -> 200. */
export interface CollectionExportJobResponse {
  jobId: string;
  collectionId: number;
  status: ExportJobStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
}
