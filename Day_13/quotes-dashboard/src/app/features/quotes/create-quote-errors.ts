import { HttpErrorResponse } from '@angular/common/http';

import { describeApiError } from '../../core/http/api-error';
import { ValidationProblemDetails } from '../../core/models/quote.models';

/** Where each part of a failed POST /api/quotes is shown. */
export interface CreateQuoteErrors {
  author?: string;
  text?: string;
  general?: string;
}

/**
 * Splits a failed POST /api/quotes into field errors and a general error.
 *
 * 400 ValidationProblem keys come from two places in the backend:
 *  - `Quote.Create` domain errors use the C# property name: "Author", "Text".
 *  - Request validation (`AddValidation` + [StringLength]) may use other casing.
 * So keys are matched case-insensitively. Any other key goes to the general area.
 *
 * 401/403 have no useful body (`Results.Forbid()`), so they get their own text.
 * Network and 5xx errors use the shared describeApiError (no stack traces, no tokens).
 */
export function mapCreateQuoteError(error: unknown): CreateQuoteErrors {
  if (!(error instanceof HttpErrorResponse)) {
    return { general: describeApiError(error) };
  }

  switch (error.status) {
    case 400:
      return mapValidationProblem(error);
    case 401:
      // The interceptor already tried one token refresh; it failed.
      return { general: 'Your session has expired. Please log in again to add a quote.' };
    case 403:
      return { general: 'Your account is not allowed to create quotes.' };
    default:
      return { general: describeApiError(error) };
  }
}

function mapValidationProblem(error: HttpErrorResponse): CreateQuoteErrors {
  const body: unknown = error.error;
  const fieldErrors =
    body && typeof body === 'object' ? (body as ValidationProblemDetails).errors : undefined;

  if (!fieldErrors || typeof fieldErrors !== 'object') {
    return { general: describeApiError(error) };
  }

  const result: CreateQuoteErrors = {};
  const other: string[] = [];

  for (const [key, messages] of Object.entries(fieldErrors)) {
    const text = (Array.isArray(messages) ? messages : [String(messages)]).join(' ');
    // "Author", "author", or a prefixed key such as "request.Author".
    switch (key.split('.').pop()!.toLowerCase()) {
      case 'author':
        result.author = join(result.author, text);
        break;
      case 'text':
        result.text = join(result.text, text);
        break;
      default:
        other.push(text);
    }
  }

  if (other.length > 0) {
    result.general = other.join(' ');
  }
  if (!result.author && !result.text && !result.general) {
    result.general = describeApiError(error);
  }
  return result;
}

function join(existing: string | undefined, next: string): string {
  return existing ? `${existing} ${next}` : next;
}
