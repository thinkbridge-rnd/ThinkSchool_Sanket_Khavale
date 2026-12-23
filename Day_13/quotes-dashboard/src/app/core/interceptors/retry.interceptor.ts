import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { retry, throwError, timer } from 'rxjs';

const MAX_RETRIES = 2;
/** Delay before the first retry; doubles each time: 300 ms, then 600 ms. */
const BASE_DELAY_MS = 300;

/** Failures that may be temporary: 0 is a network failure, the rest are server errors. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([0, 500, 502, 503, 504]);

/**
 * Retries failed GET requests with exponential backoff. Other methods are never
 * retried, because repeating them could repeat a change on the server.
 *
 * Register it AFTER authInterceptor, so it sits closer to the network: a 401 passes
 * straight through to authInterceptor, which owns the token refresh.
 *
 * When retries run out, the last HttpErrorResponse is rethrown unchanged.
 * Unsubscribing also cancels a pending retry.
 */
export const retryInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET') {
    return next(req);
  }

  return next(req).pipe(
    retry({
      count: MAX_RETRIES,
      delay: (error: unknown, retryCount) =>
        error instanceof HttpErrorResponse && RETRYABLE_STATUSES.has(error.status)
          ? timer(BASE_DELAY_MS * 2 ** (retryCount - 1))
          : throwError(() => error),
    }),
  );
};
