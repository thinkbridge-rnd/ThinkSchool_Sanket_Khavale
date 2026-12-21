/**
 * Integration tests for internal (email/password) auth against the REAL QuotesApi.
 *
 * No mock data or fake tokens: every token comes from POST /api/auth/login or /refresh.
 *
 * Credentials are NEVER in source. They are read at runtime from environment
 * variables QE_TEST_EMAIL / QE_TEST_PASSWORD (e.g. the backend's Development seed
 * user). Without them, login-dependent tests are reported as SKIPPED.
 *
 * Test-only interceptors:
 *  - `record` logs method + path + whether an Authorization header was present
 *    (never the header value) so we can count refresh calls.
 *  - `routeTo` sends `/api/...` to the backend (no dev proxy in unit tests) and
 *    can send logout to a dead port to simulate a failed revoke.
 *  - `holdRefresh` can delay delivery of a real /api/auth/refresh response, to
 *    keep a refresh "in flight" while the test logs out and logs in again.
 *
 * Side effects on the dev database: refresh-token rows for the test user are
 * created, rotated and revoked, exactly as the real app does. afterEach revokes
 * any token a test leaves behind.
 */
import {
  HttpClient,
  HttpErrorResponse,
  HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { delay, firstValueFrom } from 'rxjs';

import { authInterceptor } from '../interceptors/auth.interceptor';
import { AuthApiService } from './auth-api.service';
import { AuthService, SessionEndedError } from './auth.service';
import { RefreshTokenStorage } from './refresh-token-storage';

const BACKEND = 'http://localhost:5029';
const DEAD_PORT = 'http://localhost:59999';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const EMAIL = env['QE_TEST_EMAIL'] ?? '';
const PASSWORD = env['QE_TEST_PASSWORD'] ?? '';
const haveCredentials = EMAIL.length > 0 && PASSWORD.length > 0;

interface Sent {
  method: string;
  path: string;
  hasAuthorization: boolean;
}

let sent: Sent[] = [];
let logoutGoesToDeadPort = false;
/** When > 0, the next /api/auth/refresh response is delivered this many ms late. */
let holdRefreshMs = 0;

const record: HttpInterceptorFn = (req, next) => {
  sent.push({
    method: req.method,
    path: req.url.split('?')[0],
    hasAuthorization: req.headers.has('Authorization'),
  });
  return next(req);
};

const routeTo: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const origin = logoutGoesToDeadPort && req.url === '/api/auth/logout' ? DEAD_PORT : BACKEND;
  return next(req.clone({ url: origin + req.url }));
};

const holdRefresh: HttpInterceptorFn = (req, next) => {
  if (req.url !== '/api/auth/refresh' || holdRefreshMs <= 0) return next(req);
  const ms = holdRefreshMs;
  holdRefreshMs = 0; // one-shot: applies to the next refresh request only
  return next(req).pipe(delay(ms));
};

const count = (path: string) => sent.filter((s) => s.path === path).length;

async function waitMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Corrupts the in-memory access token (test-only access to a private signal). */
function corruptAccessToken(auth: AuthService): void {
  auth['_session'].update((s) => (s ? { ...s, accessToken: s.accessToken + 'x' } : s));
}

/** Marks the in-memory access token as expired (test-only access to a private signal). */
function expireAccessToken(auth: AuthService): void {
  auth['_session'].update((s) => (s ? { ...s, expiresAt: Date.now() - 1 } : s));
}

let backendUp = false;
beforeAll(async () => {
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('AuthService + authInterceptor (integration, real backend)', () => {
  let auth: AuthService;
  let api: AuthApiService;
  let http: HttpClient;
  let storage: RefreshTokenStorage;

  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withFetch(),
          withInterceptors([authInterceptor, record, holdRefresh, routeTo]),
        ),
      ],
    });
    auth = TestBed.inject(AuthService);
    api = TestBed.inject(AuthApiService);
    http = TestBed.inject(HttpClient);
    storage = TestBed.inject(RefreshTokenStorage);
  }

  beforeEach((ctx) => {
    if (!backendUp) ctx.skip();
    sessionStorage.clear();
    sent = [];
    logoutGoesToDeadPort = false;
    holdRefreshMs = 0;
    configure();
  });

  afterEach(async () => {
    // Revoke anything a test left behind so no live refresh tokens accumulate.
    const leftover = storage?.read();
    logoutGoesToDeadPort = false;
    if (leftover) await firstValueFrom(api.logout({ refreshToken: leftover })).catch(() => {});
    sessionStorage.clear();
  });

  const needsLogin = (ctx: { skip: () => void }) => {
    if (!haveCredentials) ctx.skip();
  };

  const likeStatus = () =>
    firstValueFrom(
      http.get<{ likeCount: number; isLikedByCurrentUser: boolean }>('/api/quotes/1/like-status'),
    );

  it('login with wrong credentials: 401 is re-thrown and no session is created', async () => {
    const error = await auth.login('nobody@example.com', 'definitely-wrong').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(401);
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.authMode()).toBe('anonymous');
    expect(storage.read()).toBeNull();
    console.log('[verify] wrong credentials -> HTTP', (error as HttpErrorResponse).status);
  });

  it('login: session only from real tokens; access token in memory, refresh token in sessionStorage', async (ctx) => {
    needsLogin(ctx);
    const before = Date.now();
    await auth.login(EMAIL, PASSWORD);

    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.authMode()).toBe('internal');
    expect(auth.userEmail()?.toLowerCase()).toBe(EMAIL.toLowerCase());

    const refreshToken = storage.read();
    expect(refreshToken).toBeTruthy();
    expect(Object.keys(sessionStorage)).toEqual(['quotes-explorer.refresh-token']);

    const session = auth['_session']()!;
    expect(Object.values(sessionStorage)).not.toContain(session.accessToken);
    const lifetimeSeconds = Math.round((session.expiresAt - before) / 1000);
    expect(lifetimeSeconds).toBeGreaterThanOrEqual(899);
    expect(lifetimeSeconds).toBeLessThanOrEqual(901);

    expect(sent.find((s) => s.path === '/api/auth/login')?.hasAuthorization).toBe(false);
    console.log('[verify] login ok: mode', auth.authMode(), '| expires_in ~', lifetimeSeconds, 's', '| sessionStorage keys', Object.keys(sessionStorage));
  });

  it('backend rotation: old refresh token is rejected after use, and reuse revokes the family', async (ctx) => {
    needsLogin(ctx);
    const r1 = (await firstValueFrom(api.login({ email: EMAIL, password: PASSWORD }))).refresh_token;

    const r2 = (await firstValueFrom(api.refresh({ refreshToken: r1 }))).refresh_token;
    expect(r2).not.toBe(r1);

    const reuse = await firstValueFrom(api.refresh({ refreshToken: r1 })).catch((e: unknown) => e);
    expect((reuse as HttpErrorResponse).status).toBe(401);

    const afterReuse = await firstValueFrom(api.refresh({ refreshToken: r2 })).catch((e: unknown) => e);
    expect((afterReuse as HttpErrorResponse).status).toBe(401);

    console.log('[verify] rotation: r1->r2 OK | reuse r1 -> 401 | r2 after reuse -> 401 (family revoked)');
  });

  it('single flight: 3 concurrent refreshAccessToken() calls make exactly 1 /refresh request', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const r1 = storage.read();

    const p1 = auth.refreshAccessToken();
    const p2 = auth.refreshAccessToken();
    const p3 = auth.refreshAccessToken();
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);

    const tokens = await Promise.all([p1, p2, p3]);
    expect(new Set(tokens).size).toBe(1);
    expect(count('/api/auth/refresh')).toBe(1);

    const r2 = storage.read();
    expect(r2).not.toBe(r1);

    // The rotated token is the one stored, and it still works (family not revoked).
    await auth.refreshAccessToken();
    expect(count('/api/auth/refresh')).toBe(2);
    expect(auth.isAuthenticated()).toBe(true);
    console.log('[verify] single flight: 3 callers -> refresh calls', 1, '| follow-up refresh OK, total', count('/api/auth/refresh'));
  });

  it('interceptor: 3 concurrent 401s -> one refresh -> all 3 retried successfully', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    corruptAccessToken(auth); // the backend will reject the signature
    sent = [];

    const results = await Promise.all([likeStatus(), likeStatus(), likeStatus()]);

    for (const r of results) {
      expect(Object.keys(r).sort()).toEqual(['isLikedByCurrentUser', 'likeCount']);
    }
    expect(count('/api/auth/refresh')).toBe(1);
    expect(count('/api/quotes/1/like-status')).toBe(6); // 3 rejected + 3 retried
    expect(sent.filter((s) => s.path === '/api/quotes/1/like-status').every((s) => s.hasAuthorization)).toBe(true);
    expect(sent.find((s) => s.path === '/api/auth/refresh')?.hasAuthorization).toBe(false);
    console.log('[verify] 3x401 -> refresh calls', count('/api/auth/refresh'), '| like-status calls', count('/api/quotes/1/like-status'), '| body', results[0]);
  });

  it('interceptor: expired access token is refreshed BEFORE the request (no 401 round trip)', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    expireAccessToken(auth);
    sent = [];

    await likeStatus();

    expect(sent.map((s) => s.path)).toEqual(['/api/auth/refresh', '/api/quotes/1/like-status']);
    console.log('[verify] expired token -> request order', sent.map((s) => s.path));
  });

  it('anonymous: no token is attached, no refresh is attempted, 401 reaches the caller', async () => {
    const error = await likeStatus().catch((e: unknown) => e);

    expect((error as HttpErrorResponse).status).toBe(401);
    expect(sent).toEqual([{ method: 'GET', path: '/api/quotes/1/like-status', hasAuthorization: false }]);
    console.log('[verify] anonymous like-status ->', (error as HttpErrorResponse).status, '| requests', sent.length);
  });

  it('signed in: public GET /api/quotes also carries the token (so isLikedByCurrentUser is personalised)', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    sent = [];
    await firstValueFrom(http.get('/api/quotes', { params: { page: 1, size: 1 } }));
    expect(sent[0]).toEqual({ method: 'GET', path: '/api/quotes', hasAuthorization: true });
  });

  it('failed refresh (invalid refresh token): session cleared, original 401 surfaced', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const realRefresh = storage.read()!;
    storage.write('not-a-valid-refresh-token');
    corruptAccessToken(auth);

    const error = await likeStatus().catch((e: unknown) => e);

    expect((error as HttpErrorResponse).status).toBe(401);
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.read()).toBeNull();
    expect(auth.sessionError()).toBe('Your session has expired. Please log in again.');
    console.log('[verify] invalid refresh token -> authenticated', auth.isAuthenticated(), '| message:', auth.sessionError());

    await firstValueFrom(api.logout({ refreshToken: realRefresh })); // clean up the real one
  });

  it('restoreSession after a "reload": stored refresh token -> new session; garbage token -> cleared', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const stored = storage.read();

    // Simulate a reload: brand-new services, sessionStorage kept.
    TestBed.resetTestingModule();
    configure();
    expect(auth.isAuthenticated()).toBe(false);

    await auth.restoreSession();
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.userEmail()?.toLowerCase()).toBe(EMAIL.toLowerCase());
    expect(storage.read()).not.toBe(stored);
    console.log('[verify] restore with valid refresh token -> authenticated', auth.isAuthenticated());

    await auth.logout();
    storage.write('garbage');
    TestBed.resetTestingModule();
    configure();
    await auth.restoreSession();
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.read()).toBeNull();
    console.log('[verify] restore with garbage token -> authenticated', auth.isAuthenticated(), '| storage cleared');
  });

  it('logout: local state cleared and the refresh token is revoked on the server', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const refreshToken = storage.read()!;

    const result = await auth.logout();

    expect(result).toEqual({ kind: 'revoked' });
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.read()).toBeNull();
    const reuse = await firstValueFrom(api.refresh({ refreshToken })).catch((e: unknown) => e);
    expect((reuse as HttpErrorResponse).status).toBe(401);
    console.log('[verify] logout ->', result, '| old refresh token now ->', (reuse as HttpErrorResponse).status);
  });

  it('logout when the server is unreachable: still logged out locally, failure reported', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const refreshToken = storage.read()!;
    logoutGoesToDeadPort = true;

    const result = await auth.logout();

    expect(result.kind).toBe('revoke-failed');
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.read()).toBeNull();
    console.log('[verify] logout with server down ->', result);

    logoutGoesToDeadPort = false;
    await firstValueFrom(api.logout({ refreshToken })); // the token is still valid server-side; revoke it
  });

  it('logout while a refresh is in flight: the late refresh cannot resurrect the session', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);

    const pending = auth.refreshAccessToken().catch((e: unknown) => e);
    await auth.logout();
    const outcome = await pending;

    // Either race order ends the same way: refresh rejected first (logout revoked R1)
    // or refresh succeeded first (its new token is discarded and revoked).
    expect(outcome).toBeInstanceOf(SessionEndedError);
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.read()).toBeNull();
    expect(auth.sessionError()).toBeNull(); // no misleading "session expired" after a deliberate logout
    console.log('[verify] logout during refresh -> refresh outcome:', (outcome as Error).name, '| authenticated', auth.isAuthenticated());
  });

  it('logout + new login while the OLD refresh is still pending: the new session keeps working', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD); // session A

    // 1. Start a refresh for session A and hold its response for 1.5 s.
    holdRefreshMs = 1500;
    const oldPromise = auth.refreshAccessToken();
    const oldRefresh = oldPromise.catch((e: unknown) => e);
    await waitMs(200); // the backend receives it; delivery is held

    // 2. Log out and log in again while A's refresh is still pending.
    await auth.logout();
    await auth.login(EMAIL, PASSWORD); // session B
    expect(auth.isAuthenticated()).toBe(true);
    sent = [];

    // 3. Session B starts its own refresh (held 2.5 s) BEFORE A's refresh finishes.
    holdRefreshMs = 2500;
    const newRefresh = auth.refreshAccessToken();
    expect(newRefresh).not.toBe(oldPromise); // B must not join A's refresh
    let newSettled = false;
    void newRefresh.then(
      () => (newSettled = true),
      () => (newSettled = true),
    );

    // 4. A's refresh finishes late while B's refresh is still in flight.
    const oldOutcome = await oldRefresh;
    const overlapped = !newSettled;
    expect(overlapped).toBe(true); // proves the two refreshes really overlapped
    expect(oldOutcome).toBeInstanceOf(SessionEndedError);

    // 5. A's late finish must not have cleared B's in-flight refresh:
    //    a new caller still joins B's refresh instead of starting a second one.
    expect(auth['refreshInFlight']).toBe(newRefresh);
    expect(auth.refreshAccessToken()).toBe(newRefresh);

    await newRefresh;
    expect(count('/api/auth/refresh')).toBe(1); // only B's refresh in this phase
    expect(auth.isAuthenticated()).toBe(true);

    // 6. Session B can call a protected endpoint, and its rotated token family is
    //    intact (a reuse would have revoked it and made this refresh fail).
    const status = await likeStatus();
    expect(Object.keys(status).sort()).toEqual(['isLikedByCurrentUser', 'likeCount']);
    await auth.refreshAccessToken();
    expect(auth.isAuthenticated()).toBe(true);

    console.log('[verify] old refresh ->', (oldOutcome as Error).name, '| overlapped with B refresh', overlapped, '| B refresh calls', 1, '| B like-status', status, '| B authenticated', auth.isAuthenticated());
  }, 15_000);

  it('auth endpoints never get the bearer token or trigger a refresh, even without SKIP_AUTH', async (ctx) => {
    needsLogin(ctx);
    await auth.login(EMAIL, PASSWORD);
    const storedBefore = storage.read();
    sent = [];

    // Direct HttpClient calls: NO SKIP_AUTH context. Spellings the backend routes to
    // /api/auth/logout (verified with curl: all return 200).
    const logoutSpellings = ['/api/auth/logout', '/api/Auth/logout', '/api/quotes/../auth/logout', '/api/%61uth/logout'];
    for (const url of logoutSpellings) {
      await firstValueFrom(http.post(url, { refreshToken: 'not-a-real-token' }));
    }

    // A 401 from an auth endpoint must reach the caller unchanged: no refresh, no retry.
    const error = await firstValueFrom(
      http.post('/api/auth/refresh', { refreshToken: 'not-a-real-token' }),
    ).catch((e: unknown) => e);
    expect((error as HttpErrorResponse).status).toBe(401);

    expect(sent.map((s) => s.path)).toEqual([...logoutSpellings, '/api/auth/refresh']);
    expect(sent.every((s) => !s.hasAuthorization)).toBe(true);
    expect(auth.isAuthenticated()).toBe(true); // the 401 did not end or touch the session
    expect(storage.read()).toBe(storedBefore);

    // Control: a normal protected API call in the same session still gets the token.
    sent = [];
    await likeStatus();
    expect(sent).toEqual([{ method: 'GET', path: '/api/quotes/1/like-status', hasAuthorization: true }]);

    console.log('[verify] auth endpoints:', sent.length, 'control call with token;', logoutSpellings.length + 1, 'auth calls without token, 0 refreshes triggered');
  });
});
