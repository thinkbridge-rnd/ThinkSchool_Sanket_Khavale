/**
 * Quote likes - QuotesStore against the REAL QuotesApi (http://localhost:5029).
 *
 * Every like count and like state asserted on comes from the backend
 * (GET /api/quotes, PUT/DELETE /like, GET /like-status). Credentials come from
 * QE_TEST_EMAIL / QE_TEST_PASSWORD; tests that need them are SKIPPED without.
 *
 * Side effects on the dev database: the test user's like on the first quote of
 * page 1 is toggled; afterEach puts every touched quote back to its original
 * state and revokes leftover refresh tokens.
 *
 * Two cases cannot be produced by the real backend with these credentials and
 * are labelled where they occur:
 *  - 404: the backend's 404 is real; only the client's list entry is made stale
 *    (as if the quote were deleted after the page loaded) to reach it.
 *  - 403: SIMULATED by a test interceptor. The real backend returns 403 only for
 *    tokens whose `sub` is not a known integer user (Entra, deleted user).
 *    This checks the store's handling, NOT API integration.
 */
import {
  HttpErrorResponse,
  HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, throwError } from 'rxjs';

import { AuthApiService } from '../../../core/auth/auth-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { RefreshTokenStorage } from '../../../core/auth/refresh-token-storage';
import { authInterceptor } from '../../../core/interceptors/auth.interceptor';
import { QuoteLikesApiService } from '../services/quote-likes-api.service';
import { ToastService } from '../../../core/layout/toast/toast.service';
import { QuotesStore } from './quotes.store';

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
/** Send like/unlike/like-status to a dead port (a real network failure). */
let likeTrafficToDeadPort = false;
/** SIMULATED 403 for PUT/DELETE /like (see file header). */
let simulateForbidden = false;

const record: HttpInterceptorFn = (req, next) => {
  sent.push({ method: req.method, path: req.url.split('?')[0], hasAuthorization: req.headers.has('Authorization') });
  return next(req);
};

const forbidden: HttpInterceptorFn = (req, next) =>
  simulateForbidden && /\/like$/.test(req.url)
    ? throwError(() => new HttpErrorResponse({ status: 403, statusText: 'Forbidden (simulated)', url: req.url }))
    : next(req);

const routeTo: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const origin = likeTrafficToDeadPort && req.url.includes('/like') ? DEAD_PORT : BACKEND;
  return next(req.clone({ url: origin + req.url }));
};

const likeRequests = () => sent.filter((s) => /\/like(-status)?$/.test(s.path));

let backendUp = false;
beforeAll(async () => {
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('QuotesStore likes (integration, real backend)', () => {
  let store: QuotesStore;
  let auth: AuthService;
  let authApi: AuthApiService;
  let likesApi: QuoteLikesApiService;
  let storage: RefreshTokenStorage;
  /** quote id -> the test user's like state before the test touched it. */
  let touched: Map<number, boolean>;

  /** Flush effects, then wait for the real page request to finish. */
  async function settle(): Promise<void> {
    TestBed.tick();
    for (let i = 0; i < 400 && store.loading(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(store.loading()).toBe(false);
  }

  async function loginAndReload(): Promise<void> {
    await auth.login(EMAIL, PASSWORD);
    await settle(); // authMode changed -> the store refetches with the token
    expect(store.status()).toBe('ready');
  }

  /** First quote on page 1 (real data), remembered for cleanup. */
  function firstQuote() {
    const quote = store.quotes()[0];
    if (!touched.has(quote.id)) touched.set(quote.id, quote.isLikedByCurrentUser);
    return quote;
  }

  const needsLogin = (ctx: { skip: () => void }) => {
    if (!haveCredentials) ctx.skip();
  };

  beforeEach(async (ctx) => {
    if (!backendUp) ctx.skip();
    sessionStorage.clear();
    sent = [];
    likeTrafficToDeadPort = false;
    simulateForbidden = false;
    touched = new Map();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch(), withInterceptors([authInterceptor, record, forbidden, routeTo]))],
    });
    store = TestBed.inject(QuotesStore);
    auth = TestBed.inject(AuthService);
    authApi = TestBed.inject(AuthApiService);
    likesApi = TestBed.inject(QuoteLikesApiService);
    storage = TestBed.inject(RefreshTokenStorage);
    await settle();
  });

  afterEach(async () => {
    likeTrafficToDeadPort = false;
    simulateForbidden = false;
    // Put every touched quote back to the test user's original like state.
    if (touched?.size && haveCredentials) {
      if (auth.authMode() !== 'internal') await auth.login(EMAIL, PASSWORD);
      for (const [id, originallyLiked] of touched) {
        const now = await firstValueFrom(likesApi.likeStatus(id));
        if (now.isLikedByCurrentUser !== originallyLiked) {
          await firstValueFrom(originallyLiked ? likesApi.like(id) : likesApi.unlike(id));
        }
      }
      await auth.logout();
    }
    const leftover = storage?.read();
    if (leftover) await firstValueFrom(authApi.logout({ refreshToken: leftover })).catch(() => {});
    sessionStorage.clear();
  });

  it('like then unlike: real PUT/DELETE, then like-status; the store shows the server values', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const before = firstQuote();
    const likesOnPageBefore = store.totalLikesOnPage();
    sent = [];

    // 1st toggle
    await store.toggleLike(before.id);
    const firstAction = before.isLikedByCurrentUser ? 'DELETE' : 'PUT';
    expect(likeRequests().map((s) => `${s.method} ${s.path}`)).toEqual([
      `${firstAction} /api/quotes/${before.id}/like`,
      `GET /api/quotes/${before.id}/like-status`,
    ]);
    expect(likeRequests().every((s) => s.hasAuthorization)).toBe(true);

    const server1 = await firstValueFrom(likesApi.likeStatus(before.id)); // independent read
    const after1 = store.quotes().find((q) => q.id === before.id)!;
    expect(after1.isLikedByCurrentUser).toBe(!before.isLikedByCurrentUser);
    expect(after1.likeCount).toBe(server1.likeCount);
    expect(after1.isLikedByCurrentUser).toBe(server1.isLikedByCurrentUser);
    expect(after1.likeCount).toBe(before.likeCount + (before.isLikedByCurrentUser ? -1 : 1));
    expect(store.totalLikesOnPage()).toBe(likesOnPageBefore + (before.isLikedByCurrentUser ? -1 : 1));
    expect(store.likeFeedback().has(before.id)).toBe(false); // success is a toast, not a card message
    expect(TestBed.inject(ToastService).toasts().at(-1)?.text).toBe(
      before.isLikedByCurrentUser ? 'Like removed successfully.' : 'Quote liked successfully.',
    );

    // 2nd toggle restores the original state
    await store.toggleLike(before.id);
    const after2 = store.quotes().find((q) => q.id === before.id)!;
    const server2 = await firstValueFrom(likesApi.likeStatus(before.id));
    expect(after2).toEqual(before);
    expect(server2).toEqual({ likeCount: before.likeCount, isLikedByCurrentUser: before.isLikedByCurrentUser });
    expect(store.likePendingIds().size).toBe(0);

    console.log('[verify] like/unlike quote', before.id, '| before', { likeCount: before.likeCount, liked: before.isLikedByCurrentUser },
      '| after 1st', { likeCount: after1.likeCount, liked: after1.isLikedByCurrentUser }, '| after 2nd', { likeCount: after2.likeCount, liked: after2.isLikedByCurrentUser });
  });

  it('duplicate clicks while a request is pending send ONE request', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const quote = firstQuote();
    sent = [];

    const first = store.toggleLike(quote.id);
    expect(store.likePendingIds().has(quote.id)).toBe(true);
    const second = store.toggleLike(quote.id);
    const third = store.toggleLike(quote.id);
    await Promise.all([first, second, third]);

    expect(likeRequests().filter((s) => s.path.endsWith('/like'))).toHaveLength(1);
    expect(likeRequests().filter((s) => s.path.endsWith('/like-status'))).toHaveLength(1);
    expect(store.likePendingIds().has(quote.id)).toBe(false);
    console.log('[verify] 3 rapid toggles -> like requests', likeRequests().length, likeRequests().map((s) => s.method));
  });

  it('anonymous: ZERO like requests; the card is told to log in', async () => {
    expect(store.canLike()).toBe(false);
    const quote = store.quotes()[0];
    sent = [];

    await store.toggleLike(quote.id);

    expect(likeRequests()).toEqual([]);
    expect(sent).toEqual([]);
    expect(store.likeFeedback().get(quote.id)).toEqual({ kind: 'login-required', message: 'Log in to like quotes.' });
    expect(store.quotes()[0]).toEqual(quote);
  });

  it('401: the session cannot be refreshed -> clear message, session ended, no like-status, anonymous reload', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const quote = firstQuote();
    const realRefresh = storage.read()!;
    storage.write('not-a-valid-refresh-token');
    auth['_session'].update((s) => (s ? { ...s, accessToken: s.accessToken + 'x' } : s)); // backend rejects it
    sent = [];

    await store.toggleLike(quote.id);

    expect(sent.map((s) => s.path)).toEqual([`/api/quotes/${quote.id}/like`, '/api/auth/refresh']);
    expect(store.likeFeedback().get(quote.id)).toEqual({
      kind: 'error',
      message: 'Your session has expired. Log in again to like quotes.',
    });
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.sessionError()).toBe('Your session has expired. Please log in again.');
    expect(store.likePendingIds().size).toBe(0);

    // The auth change reloads the page anonymously; the dashboard then shows sessionError.
    sent = [];
    await settle();
    expect(sent).toEqual([{ method: 'GET', path: '/api/quotes', hasAuthorization: false }]);
    expect(store.canLike()).toBe(false);

    await firstValueFrom(authApi.logout({ refreshToken: realRefresh })); // revoke the real one
    console.log('[verify] 401 path:', 'like -> refresh(401) -> session ended | reload without token');
  });

  it('404: real backend 404 for a quote that no longer exists (stale list entry)', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const missingId = 2_147_483_647; // int.MaxValue: route-valid, no such quote
    // Make the client's first list entry stale, as if that quote were deleted after the page loaded.
    store['_response'].update((r) => (r ? { ...r, items: [{ ...r.items[0], id: missingId }, ...r.items.slice(1)] } : r));
    const expectedMethod = store.quotes()[0].isLikedByCurrentUser ? 'DELETE' : 'PUT';
    sent = [];

    await store.toggleLike(missingId);

    expect(likeRequests().map((s) => `${s.method} ${s.path}`)).toEqual([`${expectedMethod} /api/quotes/${missingId}/like`]);
    expect(store.likeFeedback().get(missingId)).toEqual({ kind: 'error', message: 'This quote no longer exists.' });
    expect(store.likePendingIds().size).toBe(0);
    console.log('[verify] 404 path:', expectedMethod, missingId, '-> feedback', store.likeFeedback().get(missingId)?.message);
  });

  it('network error: API unreachable -> message, quote unchanged, nothing saved on the server', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const quote = firstQuote();
    likeTrafficToDeadPort = true;

    await store.toggleLike(quote.id);

    expect(store.likeFeedback().get(quote.id)).toEqual({
      kind: 'error',
      message: 'Cannot reach the server. Check your connection and that the Quotes API is running.',
    });
    expect(store.quotes().find((q) => q.id === quote.id)).toEqual(quote);
    expect(store.likePendingIds().size).toBe(0);

    likeTrafficToDeadPort = false;
    const server = await firstValueFrom(likesApi.likeStatus(quote.id));
    expect(server).toEqual({ likeCount: quote.likeCount, isLikedByCurrentUser: quote.isLikedByCurrentUser });
  });

  it('403 (SIMULATED, see header): message shown, no like-status call, quote unchanged', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    const quote = firstQuote();
    simulateForbidden = true;
    sent = [];

    await store.toggleLike(quote.id);

    expect(store.likeFeedback().get(quote.id)).toEqual({
      kind: 'error',
      message: 'Your account is not allowed to like quotes.',
    });
    expect(likeRequests().some((s) => s.path.endsWith('/like-status'))).toBe(false);
    expect(store.quotes().find((q) => q.id === quote.id)).toEqual(quote);
    expect(auth.isAuthenticated()).toBe(true); // 403 is not a session problem
  });

  it('login and logout refetch the page so isLikedByCurrentUser matches who is asking', async (ctx) => {
    needsLogin(ctx);
    const anonymousView = store.quotes()[0];
    expect(anonymousView.isLikedByCurrentUser).toBe(false); // anonymous is never "liked"

    sent = [];
    await loginAndReload();
    const quote = firstQuote();
    if (!quote.isLikedByCurrentUser) {
      await store.toggleLike(quote.id); // make sure the test user likes it (restored in afterEach)
    }
    const likedCount = store.quotes()[0].likeCount;
    expect(store.quotes()[0].isLikedByCurrentUser).toBe(true);

    await auth.logout();
    await settle();
    expect(store.quotes()[0]).toMatchObject({ id: quote.id, likeCount: likedCount, isLikedByCurrentUser: false });

    await loginAndReload();
    expect(store.quotes()[0]).toMatchObject({ id: quote.id, likeCount: likedCount, isLikedByCurrentUser: true });

    const pageLoads = sent.filter((s) => s.path === '/api/quotes').map((s) => s.hasAuthorization);
    expect(pageLoads).toEqual([true, false, true]); // login, logout, login
    console.log('[verify] page reloads on auth change (Authorization sent?):', pageLoads);
  });

  it('regression: a token refresh (same user, same mode) does NOT refetch the page', async (ctx) => {
    needsLogin(ctx);
    await loginAndReload();
    sent = [];

    await auth.refreshAccessToken(); // real rotation: new access + refresh token
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(sent.map((s) => s.path)).toEqual(['/api/auth/refresh']);
    expect(store.status()).toBe('ready');
    console.log('[verify] after a real token refresh, requests:', sent.map((s) => s.path));
  });
});
