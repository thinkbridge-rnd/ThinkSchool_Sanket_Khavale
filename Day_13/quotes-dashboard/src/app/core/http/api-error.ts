import { HttpErrorResponse } from '@angular/common/http';

import { ValidationProblemDetails } from '../models/quote.models';

/** A failed API call as typed data, read from ProblemDetails or ValidationProblemDetails. */
export interface ApiError {
  /** HTTP status; 0 for a network failure, null when the error did not come from HttpClient. */
  status: number | null;
  /** `title` from the problem details body, when there is one. */
  title: string | null;
  /** Safe to show to the user (see toApiError). */
  message: string;
  /** Messages per field from ValidationProblemDetails; empty for every other error. */
  validationErrors: Record<string, string[]>;
  /** The backend does not send one on every error (e.g. unhandled 500s). */
  traceId?: string;
}

/**
 * Statuses whose backend title is only a technical word ("Unauthorized", "Forbidden") or
 * describes the server's setup. The status stays in the text, and the backend's own words
 * stay in ApiError.title.
 */
const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  401: 'This request was not accepted. Log in and try again (HTTP 401).',
  403: 'You do not have permission to do this (HTTP 403).',
  502: 'The quotes service has a problem at the moment. Try again in a few minutes (HTTP 502).',
};

/**
 * Maps any failed call to an ApiError. Call it where the error is handled: the
 * HttpErrorResponse itself keeps flowing, because auth and feature code check for it.
 *
 * Uses only what the backend actually sends:
 *  - ValidationProblem (400): `{ title, status, errors: { field: [messages] } }`
 *  - Some endpoints return `{ status, message }` (e.g. 409 on register).
 * Never includes request headers or bodies, so tokens can never leak into the UI.
 */
export function toApiError(error: unknown): ApiError {
  if (!(error instanceof HttpErrorResponse)) {
    return {
      status: null,
      title: null,
      message: 'An unexpected error occurred.',
      validationErrors: {},
    };
  }

  const { status } = error;
  const body: unknown = error.error;
  const problem = (body && typeof body === 'object' ? body : {}) as ValidationProblemDetails & {
    message?: unknown;
  };
  const title = typeof problem.title === 'string' ? problem.title : null;
  const validationErrors = isValidationErrors(problem.errors) ? problem.errors : {};
  const validationMessages = Object.values(validationErrors).flat();

  const statusMessage = STATUS_MESSAGES[status];

  let message: string;
  if (status === 0) {
    message = 'Cannot reach the server. Check your connection and that the Quotes API is running.';
  } else if (validationMessages.length > 0) {
    message = validationMessages.join(' ');
  } else if (typeof problem.message === 'string' && problem.message.length > 0) {
    message = problem.message;
  } else if (statusMessage) {
    message = statusMessage;
  } else if (title) {
    message = title;
  } else if (status >= 500) {
    // Server error without a usable message in the body.
    message = `The Quotes API is unavailable or failed (HTTP ${status}).`;
  } else {
    message = `Request failed (HTTP ${status}).`;
  }

  return { status, title, message, validationErrors, traceId: problem.traceId };
}

/** True only for an object whose values are all arrays of strings. */
function isValidationErrors(value: unknown): value is Record<string, string[]> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (messages) =>
        Array.isArray(messages) && messages.every((message) => typeof message === 'string'),
    )
  );
}

/** The message of the typed error, for callers that only show text to the user. */
export function describeApiError(error: unknown): string {
  return toApiError(error).message;
}
