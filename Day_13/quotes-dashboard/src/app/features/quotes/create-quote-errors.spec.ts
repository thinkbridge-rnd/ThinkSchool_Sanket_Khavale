/**
 * mapCreateQuoteError: which part of a failed POST /api/quotes goes where.
 * The 400 bodies are shaped like the backend's ValidationProblem
 * (`QuoteEndpointExtensions.ToValidationProblem`: `{ errors: { "Author": [msg] } }`).
 */
import { HttpErrorResponse } from '@angular/common/http';

import { mapCreateQuoteError } from './create-quote-errors';

const httpError = (status: number, error: unknown = null) =>
  new HttpErrorResponse({ status, error, url: '/api/quotes' });

describe('mapCreateQuoteError', () => {
  it('maps domain errors (PascalCase keys) to their fields', () => {
    expect(
      mapCreateQuoteError(httpError(400, { errors: { Author: ['Author must contain at least one letter or digit.'] } })),
    ).toEqual({ author: 'Author must contain at least one letter or digit.' });
    expect(
      mapCreateQuoteError(httpError(400, { errors: { Text: ['Text must not contain control characters.'] } })),
    ).toEqual({ text: 'Text must not contain control characters.' });
  });

  it('matches keys case-insensitively (and with a prefix) and joins several messages', () => {
    expect(
      mapCreateQuoteError(
        httpError(400, { errors: { author: ['First.', 'Second.'], 'request.Text': ['Too long.'] } }),
      ),
    ).toEqual({ author: 'First. Second.', text: 'Too long.' });
  });

  it('sends unknown keys to the general area, and a 400 without errors to describeApiError', () => {
    expect(mapCreateQuoteError(httpError(400, { errors: { OwnerId: ['Owner ID must be valid.'] } }))).toEqual({
      general: 'Owner ID must be valid.',
    });
    expect(mapCreateQuoteError(httpError(400, { title: 'Bad Request' }))).toEqual({ general: 'Bad Request' });
  });

  it('gives 401 and 403 their own messages', () => {
    expect(mapCreateQuoteError(httpError(401)).general).toContain('log in again');
    expect(mapCreateQuoteError(httpError(403)).general).toBe('Your account is not allowed to create quotes.');
  });

  it('uses the shared messages for network and server failures, never a stack trace', () => {
    expect(mapCreateQuoteError(httpError(0)).general).toContain('Cannot reach the server');
    const serverError = mapCreateQuoteError(
      httpError(500, 'System.InvalidOperationException: boom\n   at QuotesApi.Something()'),
    );
    expect(serverError).toEqual({ general: 'The Quotes API is unavailable or failed (HTTP 500).' });
    expect(mapCreateQuoteError(new Error('x'))).toEqual({ general: 'An unexpected error occurred.' });
  });
});
