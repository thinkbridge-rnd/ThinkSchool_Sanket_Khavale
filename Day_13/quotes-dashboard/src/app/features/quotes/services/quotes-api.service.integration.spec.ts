/**
 * Characterization test: what GET /api/quotes of the REAL running QuotesApi sends.
 *
 * It checks the HTTP details QuotesStore hides (query, status, headers, raw body).
 * No fixed quote or total is expected, because the data changes.
 * If the backend is not reachable, every test is reported as SKIPPED (never passed).
 */
import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpResponse,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, tap } from 'rxjs';

import { toApiError } from '../../../core/http/api-error';
import { QuotesApiService } from './quotes-api.service';

const BACKEND = 'http://localhost:5029';

let sentUrl = '';
let response: HttpResponse<unknown> | null = null;

/** Sends `/api/...` to the real backend and records the exchange. */
const toRealBackend: HttpInterceptorFn = (req, next) => {
  sentUrl = req.urlWithParams;
  return next(req.clone({ url: BACKEND + req.url })).pipe(
    tap((event) => {
      if (event instanceof HttpResponse) response = event;
    }),
  );
};

let backendUp = false;

describe('GET /api/quotes contract (real backend)', () => {
  let api: QuotesApiService;

  beforeAll(async () => {
    try {
      backendUp = (await fetch(`${BACKEND}/health`)).ok;
    } catch {
      backendUp = false;
    }
  });

  beforeEach((ctx) => {
    if (!backendUp) ctx.skip();
    sentUrl = '';
    response = null;
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch(), withInterceptors([toRealBackend]))],
    });
    api = TestBed.inject(QuotesApiService);
  });

  it('page=1&size=2 -> 200 with a page envelope of typed quotes, not a bare array', async () => {
    const body = await firstValueFrom(api.getQuotes({ page: 1, size: 2 }));

    expect(sentUrl).toBe('/api/quotes?page=1&size=2');
    expect(response?.status).toBe(200);
    expect(response?.headers.get('Content-Type')).toContain('application/json');

    expect(Object.keys(body).sort()).toEqual(['items', 'page', 'size', 'totalCount']);
    expect(body).toMatchObject({ page: 1, size: 2, totalCount: expect.any(Number) });
    expect(body.items).toHaveLength(2);
    for (const quote of body.items) {
      // toEqual: exactly these five fields, no more and no fewer.
      expect(quote).toEqual({
        id: expect.any(Number),
        author: expect.any(String),
        text: expect.any(String),
        likeCount: expect.any(Number),
        isLikedByCurrentUser: expect.any(Boolean),
      });
    }
  });

  it('page=0&size=20 -> 400 application/problem+json with ValidationProblemDetails', async () => {
    const error = await firstValueFrom(api.getQuotes({ page: 0, size: 20 })).then(
      () => null,
      (e: unknown) => e as HttpErrorResponse,
    );

    expect(sentUrl).toBe('/api/quotes?page=0&size=20');
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(error?.status).toBe(400);
    expect(error?.headers.get('Content-Type')).toContain('application/problem+json');
    expect(error?.error).toMatchObject({
      type: expect.any(String),
      title: 'One or more validation errors occurred.',
      status: 400,
      errors: { page: ['Page must be greater than zero.'] },
      traceId: expect.any(String),
    });

    // The typed mapping reads the real body.
    expect(toApiError(error)).toEqual({
      status: 400,
      title: 'One or more validation errors occurred.',
      message: 'Page must be greater than zero.',
      validationErrors: { page: ['Page must be greater than zero.'] },
      traceId: error?.error.traceId,
    });
  });
});
