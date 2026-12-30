/**
 * authGuard on the app's real routes, with controlled HTTP (test inputs, not backend data).
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../../app.routes';
import { QuoteDetailPage } from '../../features/quotes/pages/quote-detail/quote-detail-page';
import { AuthService } from './auth.service';
import { RefreshTokenStorage } from './refresh-token-storage';

const TOKENS = { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 };

describe('authGuard', () => {
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => sessionStorage.clear());

  it('signed in: opens the quote', async () => {
    const login = auth.login('reader@example.com', 'password');
    http.expectOne('/api/auth/login').flush(TOKENS);
    await login;

    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/quotes/123', QuoteDetailPage);
    expect(router.url).toBe('/quotes/123');
  });

  it('signed out: goes to /login with the requested URL, and requests no quote', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/quotes/123');

    expect(router.url).toBe('/login?returnUrl=%2Fquotes%2F123');
    http.expectNone('/api/quotes/123');
  });

  it('collections: signed out goes to /login, signed in opens the page', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/collections');
    expect(router.url).toBe('/login?returnUrl=%2Fcollections');

    const login = auth.login('reader@example.com', 'password');
    http.expectOne('/api/auth/login').flush(TOKENS);
    await login;
    await harness.navigateByUrl('/collections');
    expect(router.url).toBe('/collections');
  });

  it('signed out: keeps the query string of the requested URL', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/quotes/123?from=card&x=1');
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/quotes/123?from=card&x=1');
  });

  it.each([
    ['succeeds -> opens the quote', true, '/quotes/123'],
    ['is rejected -> /login', false, '/login?returnUrl=%2Fquotes%2F123'],
  ])('session restore still running: waits; restore %s', async (_name, succeeds, expectedUrl) => {
    TestBed.inject(RefreshTokenStorage).write('stored-refresh');
    const restore = auth.restoreSession();
    expect(auth.restoring()).toBe(true);

    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/quotes/123');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(router.url).toBe('/'); // neither opened nor redirected yet

    const refresh = http.expectOne('/api/auth/refresh');
    if (succeeds) {
      refresh.flush(TOKENS);
    } else {
      refresh.flush(null, { status: 401, statusText: 'Unauthorized' });
    }
    await restore;
    await navigation;
    expect(router.url).toBe(expectedUrl);
  });

  it('the dashboard, login and register stay public, and unknown URLs go to the dashboard', async () => {
    const harness = await RouterTestingHarness.create();
    for (const url of ['/login', '/register', '/']) {
      await harness.navigateByUrl(url);
      expect(router.url).toBe(url);
    }
    await harness.navigateByUrl('/no/such/page');
    expect(router.url).toBe('/');
  });
});
