/**
 * retryInterceptor rules and timing. Failures are produced with HttpTestingController
 * and fake timers, because the real backend cannot be told to fail on demand.
 */
import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AuthService } from '../auth/auth.service';
import { EntraAuthService } from '../auth/entra/entra-auth.service';
import { authInterceptor } from './auth.interceptor';
import { retryInterceptor } from './retry.interceptor';

const URL = '/api/quotes';

let http: HttpClient;
let backend: HttpTestingController;

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  vi.useRealTimers();
  backend.verify(); // no unexpected request is left open
});

/** Answers the one open request with this status (0 = network failure). */
function fail(status: number): void {
  const request = backend.expectOne(URL);
  if (status === 0) {
    request.error(new ProgressEvent('error'));
  } else {
    request.flush(null, { status, statusText: 'Failed' });
  }
}

describe('retryInterceptor', () => {
  let result: unknown;
  let error: HttpErrorResponse | undefined;

  function send(method: string) {
    return http.request(method, URL).subscribe({
      next: (value) => (result = value),
      error: (e: HttpErrorResponse) => (error = e),
    });
  }

  beforeEach(() => {
    result = undefined;
    error = undefined;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([retryInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  it('waits 300 ms, then 600 ms, then rethrows the last error unchanged', () => {
    send('GET');
    fail(503);

    vi.advanceTimersByTime(299);
    backend.expectNone(URL);
    vi.advanceTimersByTime(1);
    fail(503);

    vi.advanceTimersByTime(599);
    backend.expectNone(URL);
    vi.advanceTimersByTime(1);
    expect(error).toBeUndefined();
    fail(500);

    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(error?.status).toBe(500); // the last failure, not the first
    vi.advanceTimersByTime(10_000);
    backend.expectNone(URL);
  });

  it.each([0, 500, 502, 503, 504])('GET: status %i is retried and can recover', (status) => {
    send('GET');
    fail(status);
    vi.advanceTimersByTime(300);
    backend.expectOne(URL).flush({ ok: true });

    expect(result).toEqual({ ok: true });
    expect(error).toBeUndefined();
  });

  it.each([400, 401, 403, 404, 409, 429])('GET: status %i is not retried', (status) => {
    send('GET');
    fail(status);

    expect(error?.status).toBe(status);
    vi.advanceTimersByTime(10_000);
    backend.expectNone(URL);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s is never retried', (method) => {
    send(method);
    fail(503);

    expect(error?.status).toBe(503);
    vi.advanceTimersByTime(10_000);
    backend.expectNone(URL);
  });

  it('unsubscribing during the backoff cancels the retry', () => {
    const subscription = send('GET');
    fail(503);
    subscription.unsubscribe();

    vi.advanceTimersByTime(10_000);
    backend.expectNone(URL);
    expect(error).toBeUndefined();
  });
});

describe('retryInterceptor after authInterceptor (same order as app.config.ts)', () => {
  it('401 -> one refresh, no backoff; a 503 on the resent request is retried with the new token', async () => {
    const tokenAfterUnauthorized = vi.fn().mockResolvedValue('new-token');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, retryInterceptor])),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            authMode: () => 'internal',
            getValidAccessToken: () => Promise.resolve('old-token'),
            tokenAfterUnauthorized,
          },
        },
        { provide: EntraAuthService, useValue: {} },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);

    let result: unknown;
    http.get(URL).subscribe((value) => (result = value));

    /** The one open request, checked for its token. */
    const requestWith = (token: string) => {
      const request = backend.expectOne(URL);
      expect(request.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
      return request;
    };

    await vi.advanceTimersByTimeAsync(0);
    requestWith('old-token').flush(null, { status: 401, statusText: 'Unauthorized' });

    await vi.advanceTimersByTimeAsync(0); // resent at once: the 401 did not wait for a backoff
    requestWith('new-token').flush(null, { status: 503, statusText: 'Unavailable' });

    await vi.advanceTimersByTimeAsync(300);
    requestWith('new-token').flush({ ok: true });

    expect(result).toEqual({ ok: true });
    expect(tokenAfterUnauthorized).toHaveBeenCalledExactlyOnceWith('old-token');
  });
});
