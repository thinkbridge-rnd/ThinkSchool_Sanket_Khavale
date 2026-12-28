/**
 * Mapping of failed calls to ApiError. The bodies copy the shapes QuotesApi sends;
 * the real 400 is checked in quotes-api.service.integration.spec.ts.
 */
import { HttpErrorResponse } from '@angular/common/http';

import { describeApiError, toApiError } from './api-error';

const failed = (status: number, error: unknown = null) =>
  new HttpErrorResponse({ status, error, url: '/api/quotes' });

describe('toApiError', () => {
  it('ValidationProblemDetails: keeps the field errors and trace id', () => {
    const errors = {
      page: ['Page must be greater than zero.'],
      size: ['Size must be between 1 and 100.'],
    };
    const title = 'One or more validation errors occurred.';

    expect(toApiError(failed(400, { title, status: 400, errors, traceId: '00-abc-01' }))).toEqual({
      status: 400,
      title,
      message: 'Page must be greater than zero. Size must be between 1 and 100.',
      validationErrors: errors,
      traceId: '00-abc-01',
    });
  });

  it('ordinary ProblemDetails: uses the title, has no field errors, and never shows `detail`', () => {
    const body = { title: 'An unexpected error occurred.', status: 500, detail: 'internal text' };

    expect(toApiError(failed(500, body))).toEqual({
      status: 500,
      title: body.title,
      message: body.title,
      validationErrors: {},
      traceId: undefined,
    });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a string', 'internal text'],
    ['an array', [['internal text']]],
    ['a field with a plain string', { page: 'internal text' }],
    ['a field with null', { page: null }],
    ['a field with a non-string message', { page: ['Bad page.', { detail: 'internal text' }] }],
    ['one valid and one malformed field', { page: ['Bad page.'], size: 42 }],
  ])('malformed errors (%s): no field errors, falls back to the title', (_case, errors) => {
    const title = 'One or more validation errors occurred.';

    expect(toApiError(failed(400, { title, status: 400, errors }))).toEqual({
      status: 400,
      title,
      message: title,
      validationErrors: {},
      traceId: undefined,
    });
  });

  it('network failure: status 0 with the connection message', () => {
    expect(toApiError(failed(0, new TypeError('Failed to fetch')))).toMatchObject({
      status: 0,
      title: null,
      message: 'Cannot reach the server. Check your connection and that the Quotes API is running.',
      validationErrors: {},
    });
  });

  it('server error without a problem body (e.g. the dev proxy): message from the status', () => {
    expect(toApiError(failed(502, 'Bad gateway'))).toMatchObject({
      status: 502,
      title: null,
      message: 'The quotes service has a problem at the moment. Try again in a few minutes (HTTP 502).',
    });
  });

  it('friendlier wording keeps the original title for diagnosis', () => {
    const title = 'The quotes service is misconfigured.';
    expect(toApiError(failed(502, { title, status: 502 }))).toMatchObject({ status: 502, title });
  });

  it('an error that is not from HttpClient: null status', () => {
    expect(toApiError(new Error('boom'))).toMatchObject({
      status: null,
      message: 'An unexpected error occurred.',
    });
  });
});

describe('describeApiError', () => {
  const validationTitle = 'One or more validation errors occurred.';

  // Every message branch, with the exact text the screens showed before ApiError existed.
  it.each<[string, unknown, string]>([
    [
      'network failure',
      failed(0, new TypeError('Failed to fetch')),
      'Cannot reach the server. Check your connection and that the Quotes API is running.',
    ],
    [
      '400 with field errors',
      failed(400, { title: validationTitle, errors: { page: ['Bad page.'], size: ['Bad size.'] } }),
      'Bad page. Bad size.',
    ],
    [
      '400 with empty field errors',
      failed(400, { title: validationTitle, errors: {} }),
      validationTitle,
    ],
    [
      '409 with a backend message',
      failed(409, { title: 'Conflict', message: 'Email is already registered.' }),
      'Email is already registered.',
    ],
    [
      '401 with a technical title',
      failed(401, { title: 'Unauthorized', status: 401 }),
      'This request was not accepted. Log in and try again (HTTP 401).',
    ],
    ['403 without a body', failed(403), 'You do not have permission to do this (HTTP 403).'],
    [
      '403 with a backend message',
      failed(403, { title: 'Forbidden', message: 'Account is locked.' }),
      'Account is locked.',
    ],
    [
      '502 from the Azure Function',
      failed(502, { title: 'The quotes service is misconfigured.', status: 502 }),
      'The quotes service has a problem at the moment. Try again in a few minutes (HTTP 502).',
    ],
    ['404 with a title', failed(404, { title: 'Not Found', status: 404 }), 'Not Found'],
    ['4xx without a body', failed(429), 'Request failed (HTTP 429).'],
    [
      '500 with a title',
      failed(500, { title: 'Server failed.', detail: 'internal' }),
      'Server failed.',
    ],
    ['5xx without a body', failed(503), 'The Quotes API is unavailable or failed (HTTP 503).'],
    [
      '5xx with a text body',
      failed(500, 'stack'),
      'The Quotes API is unavailable or failed (HTTP 500).',
    ],
    ['an error that is not from HttpClient', new Error('boom'), 'An unexpected error occurred.'],
  ])('%s: keeps its message, and matches the typed mapper', (_case, error, message) => {
    expect(describeApiError(error)).toBe(message);
    expect(toApiError(error).message).toBe(message);
  });
});
