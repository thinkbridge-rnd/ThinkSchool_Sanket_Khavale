/**
 * Internal vs Microsoft authentication stay separate - integration tests.
 *
 * Real pieces: QuotesApi backend (http://localhost:5029), authInterceptor,
 * AuthService, EntraAuthService, MsalService, MsalBroadcastService.
 * Test double: MSAL Browser's PublicClientApplication (src/testing/msal-test-double.ts),
 * because there is no SPA app registration yet and jsdom cannot open popups.
 *
 * The double's tokens are labelled strings, NOT real Entra tokens, so the real
 * backend answers 401 on protected endpoints. That is expected, and it is what
 * lets these tests drive the interceptor's real 401 path. Real Entra acceptance by
 * the backend is NOT verified here (pending Azure configuration).
 *
 * Internal-mode tests use real credentials from QE_TEST_EMAIL / QE_TEST_PASSWORD
 * and are SKIPPED without them.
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
import { MSAL_INSTANCE } from '@azure/msal-angular';
import { BrowserAuthError, BrowserAuthErrorCodes, InteractionRequiredAuthError } from '@azure/msal-browser';
import { EMPTY, firstValueFrom } from 'rxjs';

import { MsalTestDouble } from '../../../testing/msal-test-double';
import { authInterceptor } from '../interceptors/auth.interceptor';
import { AuthApiService } from './auth-api.service';
import { AuthModeConflictError, AuthService } from './auth.service';
import { EntraConfig } from './entra/entra.config';
import { EntraAuthService } from './entra/entra-auth.service';
import { provideEntraAuth } from './entra/entra.providers';
import { RefreshTokenStorage } from './refresh-token-storage';

const BACKEND = 'http://localhost:5029';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const EMAIL = env['QE_TEST_EMAIL'] ?? '';
const PASSWORD = env['QE_TEST_PASSWORD'] ?? '';
const haveCredentials = EMAIL.length > 0 && PASSWORD.length > 0;

/** Obviously fake, well-formed values (not configuration). */
const TEST_CONFIG: EntraConfig = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  spaClientId: '22222222-2222-2222-2222-222222222222',
  apiScopes: ['api://33333333-3333-3333-3333-333333333333/access_as_user'],
  redirectUri: 'http://localhost:4200/auth/redirect',
};

const INTERNAL_REFRESH_KEY = 'quotes-explorer.refresh-token';

interface Sent {
  method: string;
  url: string;
  /** Kept in memory for equality checks only; never printed. */
  authorization: string | null;
}

let sent: Sent[] = [];

const record: HttpInterceptorFn = (req, next) => {
  sent.push({ method: req.method, url: req.url, authorization: req.headers.get('Authorization') });
  return next(req);
};

/** Records third-party requests but never sends them (no traffic to Microsoft or anyone else). */
const blockExternal: HttpInterceptorFn = (req, next) => (req.url.startsWith('/api/') ? next(req) : EMPTY);

const routeTo: HttpInterceptorFn = (req, next) =>
  req.url.startsWith('/api/') ? next(req.clone({ url: BACKEND + req.url })) : next(req);

const requestsTo = (prefix: string) => sent.filter((s) => s.url.toLowerCase().startsWith(prefix));

let backendUp = false;
beforeAll(async () => {
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('Internal and Microsoft auth are separate (real backend + MSAL test double)', () => {
  let msal: MsalTestDouble;
  let auth: AuthService;
  let entra: EntraAuthService;
  let http: HttpClient;
  let storage: RefreshTokenStorage;
  let api: AuthApiService;

  const likeStatus = () => firstValueFrom(http.get('/api/quotes/1/like-status'));

  beforeEach(async (ctx) => {
    if (!backendUp) ctx.skip();
    sessionStorage.clear();
    sent = [];
    msal = new MsalTestDouble();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withFetch(), withInterceptors([authInterceptor, record, blockExternal, routeTo])),
        provideEntraAuth(TEST_CONFIG),
        { provide: MSAL_INSTANCE, useValue: msal },
      ],
    });
    auth = TestBed.inject(AuthService);
    entra = TestBed.inject(EntraAuthService);
    http = TestBed.inject(HttpClient);
    storage = TestBed.inject(RefreshTokenStorage);
    api = TestBed.inject(AuthApiService);
    await entra.initialize();
  });

  afterEach(async () => {
    const leftover = storage?.read();
    if (leftover) await firstValueFrom(api.logout({ refreshToken: leftover })).catch(() => {});
    sessionStorage.clear();
  });

  async function signInWithMicrosoft(): Promise<void> {
    await auth.signInWithMicrosoft();
    expect(auth.authMode()).toBe('entra');
    msal.calls.length = 0;
    sent = [];
  }

  // ---------------------------------------------------------------- Microsoft mode

  it('Microsoft mode: 401 -> ONE MSAL forceRefresh + ONE retry; internal refresh endpoint never called', async () => {
    await signInWithMicrosoft();

    const error = (await likeStatus().catch((e: unknown) => e)) as HttpErrorResponse;

    expect(error.status).toBe(401); // the real backend rejects the double's token
    const silent = msal.callsTo('acquireTokenSilent').map((c) => (c.request as { forceRefresh: boolean }).forceRefresh);
    expect(silent).toEqual([false, true]);
    expect(sent.map((s) => s.url)).toEqual(['/api/quotes/1/like-status', '/api/quotes/1/like-status']);
    expect(sent[0].authorization).toBe('Bearer test-double-access-token-2'); // -1 was issued at sign-in
    expect(sent[1].authorization).toBe('Bearer test-double-access-token-3'); // the forced new token
    expect(requestsTo('/api/auth/')).toHaveLength(0);
    expect(sessionStorage.getItem(INTERNAL_REFRESH_KEY)).toBeNull();
    expect(msal.callsTo('acquireTokenPopup')).toHaveLength(0); // background: never a popup
    expect(auth.authMode()).toBe('entra'); // a 401 does not sign the user out of Microsoft
    console.log('[verify] entra 401 -> MSAL silent calls (forceRefresh):', silent, '| API calls', sent.length, '| /api/auth/* calls', requestsTo('/api/auth/').length);
  });

  it('Microsoft mode: 401 and MSAL returns the SAME token -> no retry', async () => {
    await signInWithMicrosoft();
    msal.acquireTokenSilentImpl = (request) => Promise.resolve(msal.result('test-double-access-token-same', request.account!));

    const error = (await likeStatus().catch((e: unknown) => e)) as HttpErrorResponse;

    expect(error.status).toBe(401);
    expect(sent).toHaveLength(1);
    expect(msal.callsTo('acquireTokenSilent')).toHaveLength(2);
  });

  it('Microsoft mode: silent needs interaction -> request goes without a token, no popup, UI is told', async () => {
    await signInWithMicrosoft();
    msal.acquireTokenSilentImpl = () =>
      Promise.reject(new InteractionRequiredAuthError('interaction_required', 'test-correlation-id'));

    const error = (await likeStatus().catch((e: unknown) => e)) as HttpErrorResponse;

    expect(error.status).toBe(401);
    expect(sent).toEqual([{ method: 'GET', url: '/api/quotes/1/like-status', authorization: null }]);
    expect(msal.callsTo('acquireTokenPopup')).toHaveLength(0);
    expect(entra.interactionRequired()).toBe(true);
    expect(requestsTo('/api/auth/')).toHaveLength(0);
  });

  it('Microsoft mode: auth endpoints and third-party URLs never get the Microsoft token; MSAL is not even asked', async () => {
    await signInWithMicrosoft();

    // Direct calls, no SKIP_AUTH. All of these are routed by the backend to /api/auth/*.
    const authUrls = ['/api/auth/logout', '/api/Auth/logout', '/api/quotes/../auth/logout', '/api/%61uth/logout'];
    for (const url of authUrls) {
      await firstValueFrom(http.post(url, { refreshToken: 'not-a-real-token' }));
    }
    const refresh = (await firstValueFrom(http.post('/api/auth/refresh', { refreshToken: 'not-a-real-token' })).catch(
      (e: unknown) => e,
    )) as HttpErrorResponse;
    expect(refresh.status).toBe(401);

    // Third-party URLs (blocked by the test before leaving the machine).
    for (const url of ['https://graph.microsoft.com/v1.0/me', 'https://login.microsoftonline.com/common/oauth2/v2.0/token']) {
      await firstValueFrom(http.get(url), { defaultValue: null });
    }

    expect(sent).toHaveLength(authUrls.length + 1 + 2);
    expect(sent.every((s) => s.authorization === null)).toBe(true);
    expect(msal.callsTo('acquireTokenSilent')).toHaveLength(0);
    expect(auth.authMode()).toBe('entra');

    // Control: a QuotesApi call in the same session does get the Microsoft token.
    sent = [];
    await firstValueFrom(http.get('/api/quotes', { params: { page: 1, size: 1 } }));
    expect(sent[0].authorization).toMatch(/^Bearer test-double-access-token-\d+$/);
    console.log('[verify] entra: auth/third-party calls without token', authUrls.length + 3, '| MSAL asked for those: 0 | control call with token: 1');
  });

  it('Microsoft sign-out: MSAL logout popup; internal /api/auth/logout is NOT called', async () => {
    await signInWithMicrosoft();

    const result = await auth.logout();

    expect(result).toEqual({ kind: 'microsoft-signed-out' });
    expect(auth.authMode()).toBe('anonymous');
    expect(msal.callsTo('logoutPopup')).toHaveLength(1);
    expect(sent).toHaveLength(0); // no HTTP at all from our side
  });

  it('exclusivity: email/password login is refused while signed in with Microsoft (no request sent)', async () => {
    await signInWithMicrosoft();

    const error = await auth.login('someone@example.com', 'irrelevant-password').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AuthModeConflictError);
    expect(sent).toHaveLength(0);
    expect(auth.authMode()).toBe('entra');
    expect(sessionStorage.getItem(INTERNAL_REFRESH_KEY)).toBeNull();
  });

  it('a cancelled Microsoft popup leaves the app anonymous (no partial session)', async () => {
    msal.loginPopupImpl = () => Promise.reject(new BrowserAuthError(BrowserAuthErrorCodes.userCancelled, 'test'));

    await expect(auth.signInWithMicrosoft()).rejects.toMatchObject({ code: 'cancelled' });
    expect(auth.authMode()).toBe('anonymous');
    sent = [];
    await likeStatus().catch(() => undefined);
    expect(sent[0].authorization).toBeNull();
  });

  // ---------------------------------------------------------------- internal mode

  it('internal mode: MSAL is never asked for a token and never sees an internal token', async (ctx) => {
    if (!haveCredentials) ctx.skip();
    await auth.login(EMAIL, PASSWORD);
    const internalRefreshToken = storage.read();
    expect(internalRefreshToken).not.toBeNull();
    msal.calls.length = 0;
    sent = [];

    const body = await likeStatus();
    expect(Object.keys(body as object).sort()).toEqual(['isLikedByCurrentUser', 'likeCount']);
    expect(sent[0].authorization).toMatch(/^Bearer ey/); // the real internal JWT

    // Microsoft sign-in is refused while the internal session exists.
    const error = await auth.signInWithMicrosoft().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthModeConflictError);

    expect(msal.calls).toEqual([]); // not one call into MSAL
    expect(auth.authMode()).toBe('internal');

    // Internal logout uses the internal endpoint only.
    sent = [];
    const result = await auth.logout();
    expect(result).toEqual({ kind: 'revoked' });
    expect(sent.map((s) => s.url)).toEqual(['/api/auth/logout']);
    expect(msal.calls).toEqual([]);
    console.log('[verify] internal mode: MSAL calls', msal.calls.length, '| logout endpoint', sent[0].url);
  });
});
