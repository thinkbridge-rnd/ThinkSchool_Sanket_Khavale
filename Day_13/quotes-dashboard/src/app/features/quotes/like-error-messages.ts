import { HttpErrorResponse } from '@angular/common/http';

import { describeApiError } from '../../core/http/api-error';

/**
 * User-facing message for a failed like/unlike/like-status call.
 *
 * The backend's 401/403/404 bodies are generic problem+json titles
 * ("Unauthorized", "Forbidden", "Not Found"), so each status gets its own
 * explanation here. Everything else (network, 5xx) uses describeApiError.
 */
export function likeErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 401:
        // The interceptor already tried a token refresh; it failed, so the session ended.
        return 'Your session has expired. Log in again to like quotes.';
      case 403:
        // Backend: the token's `sub` is not a known integer user (e.g. a Microsoft account).
        return 'Your account is not allowed to like quotes.';
      case 404:
        return 'This quote no longer exists.';
    }
  }
  return describeApiError(error);
}
