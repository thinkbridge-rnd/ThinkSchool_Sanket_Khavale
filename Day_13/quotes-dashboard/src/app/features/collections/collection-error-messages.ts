import { HttpErrorResponse } from '@angular/common/http';

import { describeApiError } from '../../core/http/api-error';

/** What the user was doing when the call failed. */
export type CollectionAction = 'create' | 'add' | 'remove' | 'export' | 'status' | 'download';

const COLLECTION_NOT_FOUND = 'This collection was not found on the server.';
/** Export jobs are kept in the API's memory, so a restart loses them. */
export const EXPORT_LOST_MESSAGE =
  'This export is no longer available, probably because the server restarted. Export the collection again.';

const NOT_FOUND_MESSAGES: Readonly<Record<CollectionAction, string>> = {
  create: 'Collections are not available on this server.',
  add: COLLECTION_NOT_FOUND,
  remove: COLLECTION_NOT_FOUND,
  export: COLLECTION_NOT_FOUND,
  status: EXPORT_LOST_MESSAGE,
  download: EXPORT_LOST_MESSAGE,
};

/** User-facing message for a failed collection or export call. */
export function collectionErrorMessage(action: CollectionAction, error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 400:
        // ApiExceptionHandler: a generic `title`, and the actual reason in `detail`.
        return problemDetail(error) ?? describeApiError(error);
      case 401:
        // The interceptor already tried a token refresh.
        return 'Your session has expired. Log in again to continue.';
      case 403:
        return 'Your account is not allowed to use collections.';
      case 404:
        return NOT_FOUND_MESSAGES[action];
      case 409:
        if (action === 'download') return 'The file is not ready yet.';
        break;
      case 410:
        if (action === 'download') return EXPORT_LOST_MESSAGE;
        break;
      case 503:
        if (action === 'export') return 'The export queue is full. Try again in a moment.';
        break;
    }
  }
  return describeApiError(error);
}

function problemDetail(error: HttpErrorResponse): string | null {
  const body: unknown = error.error;
  const detail =
    body && typeof body === 'object' ? (body as { detail?: unknown }).detail : undefined;
  return typeof detail === 'string' && detail.length > 0 ? detail : null;
}
