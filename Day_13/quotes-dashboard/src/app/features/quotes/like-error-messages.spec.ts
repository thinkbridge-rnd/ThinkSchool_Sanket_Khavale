/**
 * Message mapping for failed like requests (pure function, no HTTP).
 * The HttpErrorResponse objects are constructed here to check the mapping only;
 * the live 401/404/network paths are exercised against the real backend in
 * quotes.store.likes.integration.spec.ts.
 */
import { HttpErrorResponse } from '@angular/common/http';

import { likeErrorMessage } from './like-error-messages';

const httpError = (status: number, error: unknown = null) =>
  new HttpErrorResponse({ status, error, url: '/api/quotes/1/like' });

describe('likeErrorMessage', () => {
  it('gives 401, 403 and 404 their own messages (the backend bodies only say "Unauthorized" etc.)', () => {
    expect(likeErrorMessage(httpError(401, { title: 'Unauthorized', status: 401 }))).toBe(
      'Your session has expired. Log in again to like quotes.',
    );
    expect(likeErrorMessage(httpError(403, { title: 'Forbidden', status: 403 }))).toBe(
      'Your account is not allowed to like quotes.',
    );
    expect(likeErrorMessage(httpError(404, { title: 'Not Found', status: 404 }))).toBe('This quote no longer exists.');
  });

  it('network failure and server errors fall back to the shared API messages', () => {
    expect(likeErrorMessage(httpError(0))).toBe(
      'Cannot reach the server. Check your connection and that the Quotes API is running.',
    );
    expect(likeErrorMessage(httpError(500))).toBe('The Quotes API is unavailable or failed (HTTP 500).');
    expect(likeErrorMessage(new Error('boom'))).toBe('An unexpected error occurred.');
  });
});
