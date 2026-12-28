/**
 * The base URL rules, and the order of the real interceptor chain: tokens are
 * attached while the URL is still relative, then the URL becomes absolute.
 */
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { appConfig } from '../../app.config';
import { AuthApiService } from '../auth/auth-api.service';
import { AuthMode, AuthService } from '../auth/auth.service';
import { EntraAuthService } from '../auth/entra/entra-auth.service';
import { API_BASE_URL, apiBaseUrlInterceptor } from './api-base-url.interceptor';

const BASE = 'https://bff.example';

let http: HttpClient;
let backend: HttpTestingController;

afterEach(() => backend.verify());

describe('apiBaseUrlInterceptor', () => {
  function setup(baseUrl: string): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiBaseUrlInterceptor])),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: baseUrl },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  }

  it('sends /api requests to the configured origin and keeps the query', () => {
    setup(BASE);
    http.get('/api/quotes', { params: { page: 2, size: 20 } }).subscribe();
    backend.expectOne(`${BASE}/api/quotes?page=2&size=20`).flush({});
  });

  it('leaves /api relative when no origin is configured (development proxy)', () => {
    setup('');
    http.get('/api/quotes').subscribe();
    backend.expectOne('/api/quotes').flush({});
  });

  it.each(['https://other.example/api/quotes', '//other.example/api/x', '/apifoo', '/assets/a.json'])(
    'does not touch %s',
    (url) => {
      setup(BASE);
      http.get(url).subscribe();
      backend.expectOne(url).flush({});
    },
  );
});

describe('the interceptor chain from app.config.ts', () => {
  let tokens: string[];

  beforeEach(() => {
    tokens = ['old-token', 'new-token'];
    TestBed.configureTestingModule({
      providers: [
        // The real registration, so changing the order in app.config.ts fails here.
        ...appConfig.providers,
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: BASE },
        {
          provide: AuthService,
          useValue: {
            authMode: (): AuthMode => 'internal',
            restoreSession: () => Promise.resolve(),
            getValidAccessToken: () => Promise.resolve(tokens[0]),
            tokenAfterUnauthorized: () => Promise.resolve(tokens[1]),
          },
        },
        { provide: EntraAuthService, useValue: { initialize: () => Promise.resolve() } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  /** Lets the token promises settle. */
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it('attaches the user token and then makes the URL absolute', async () => {
    http.put('/api/quotes/1/like', null).subscribe();
    await settle();

    const sent = backend.expectOne(`${BASE}/api/quotes/1/like`);
    expect(sent.request.headers.get('Authorization')).toBe('Bearer old-token');
    sent.flush({});
  });

  it('resends to the same origin with the refreshed token after a 401', async () => {
    http.put('/api/quotes/1/like', null).subscribe();
    await settle();
    backend
      .expectOne(`${BASE}/api/quotes/1/like`)
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    const resent = backend.expectOne(`${BASE}/api/quotes/1/like`);
    expect(resent.request.headers.get('Authorization')).toBe('Bearer new-token');
    resent.flush({});
  });

  it('register goes to the origin with its secret header and without a bearer token', () => {
    TestBed.inject(AuthApiService)
      .register({ email: 'a@example.com', password: 'password123' }, 'typed-by-the-user')
      .subscribe();

    const sent = backend.expectOne(`${BASE}/api/auth/register`);
    expect(sent.request.headers.get('X-Registration-Secret')).toBe('typed-by-the-user');
    expect(sent.request.headers.has('Authorization')).toBe(false);
    sent.flush({ message: 'ok', email: 'a@example.com' });
  });

  it('never sends a token to another origin', () => {
    http.get('https://other.example/api/quotes').subscribe();

    const sent = backend.expectOne('https://other.example/api/quotes');
    expect(sent.request.headers.has('Authorization')).toBe(false);
    sent.flush({});
  });
});
