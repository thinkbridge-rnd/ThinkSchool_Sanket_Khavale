import { HttpErrorResponse } from '@angular/common/http';

import { ValidationProblemDetails } from '../models/quote.models';

/**
 * Turns a failed HTTP call into a message that is safe to show to the user.
 *
 * Uses only what the backend actually sends:
 *  - ValidationProblem (400): `{ title, status, errors: { field: [messages] } }`
 *  - Some endpoints return `{ status, message }` (e.g. 409 on register).
 * Never includes request headers or bodies, so tokens can never leak into the UI.
 */
export function describeApiError(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'An unexpected error occurred.';
  }

  if (error.status === 0) {
    return 'Cannot reach the server. Check your connection and that the Quotes API is running.';
  }

  const body: unknown = error.error;

  if (body && typeof body === 'object') {
    const problem = body as ValidationProblemDetails & { message?: unknown };

    if (problem.errors) {
      const messages = Object.values(problem.errors).flat();
      if (messages.length > 0) {
        return messages.join(' ');
      }
    }

    if (typeof problem.message === 'string' && problem.message.length > 0) {
      return problem.message;
    }

    if (typeof problem.title === 'string' && problem.title.length > 0) {
      return problem.title;
    }
  }

  if (error.status >= 500) {
    // In development the /api proxy also answers 500 when the backend is not running.
    return `The Quotes API is unavailable or failed (HTTP ${error.status}).`;
  }

  return `Request failed (HTTP ${error.status}).`;
}
