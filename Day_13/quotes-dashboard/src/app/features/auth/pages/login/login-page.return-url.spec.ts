/**
 * Email/password login and `returnUrl`, on the app's real routes with controlled HTTP
 * (test inputs, not backend data).
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../../../../app.routes';
import { AuthService } from '../../../../core/auth/auth.service';
import { EntraAuthService } from '../../../../core/auth/entra/entra-auth.service';
import { RefreshTokenStorage } from '../../../../core/auth/refresh-token-storage';

const TOKENS = { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 };

describe('LoginPage - return URL', () => {
  let http: HttpTestingController;
  let router: Router;
  let harness: RouterTestingHarness;

  const page = () => harness.routeNativeElement!;

  function type(selector: string, value: string): void {
    const input = page().querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  /** Fills in and submits the form; the test answers the returned login request. */
  function submitLogin() {
    type('#login-email', 'reader@example.com');
    type('#login-password', 'correct horse');
    page().querySelector('form')!.dispatchEvent(new Event('submit'));
    return http.expectOne('/api/auth/login');
  }

  /** Lets the login promise and any navigation after it finish. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    harness.detectChanges();
  }

  beforeEach(async () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => sessionStorage.clear());

  it('no return URL: stays on the login page and shows who is signed in, as before', async () => {
    await harness.navigateByUrl('/login');
    submitLogin().flush(TOKENS);
    await settle();

    expect(router.url).toBe('/login');
    expect(page().textContent).toContain('Signed in as');
    expect(page().querySelector('.browse-quotes')?.getAttribute('href')).toBe('/');
  });

  it('redirected from /quotes/123: login returns there, replaces /login in history and loads the quote', async () => {
    await harness.navigateByUrl('/quotes/123');
    expect(router.url).toBe('/login?returnUrl=%2Fquotes%2F123');
    const navigate = vi.spyOn(router, 'navigateByUrl');

    submitLogin().flush(TOKENS);
    await vi.waitFor(() => expect(router.url).toBe('/quotes/123'));
    harness.detectChanges();

    expect(navigate).toHaveBeenCalledWith('/quotes/123', { replaceUrl: true });
    http.expectOne('/api/quotes/123').flush({
      id: 123,
      author: 'Test input author',
      text: 'Test input text',
      likeCount: 2,
      isLikedByCurrentUser: true,
    });
    harness.detectChanges();
    expect(page().textContent).toContain('Test input text');
  });

  it.each([
    'https://evil.com',
    '//evil.com',
    '/%2Fevil.com',
    '/%5Cevil.com',
    '/%252Fevil.com',
    'javascript:alert(1)',
  ])('unsafe return URL %s: signed in, but no navigation', async (returnUrl) => {
    await harness.navigateByUrl(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
    const before = router.url;
    const navigate = vi.spyOn(router, 'navigateByUrl');

    submitLogin().flush(TOKENS);
    await settle();

    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(router.url).toBe(before);
    expect(page().textContent).toContain('Signed in as');
  });

  it('failed login: shows the error and does not navigate; a later success still returns', async () => {
    await harness.navigateByUrl('/quotes/123');
    submitLogin().flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    expect(router.url).toBe('/login?returnUrl=%2Fquotes%2F123');
    expect(page().querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();

    submitLogin().flush(TOKENS);
    await vi.waitFor(() => expect(router.url).toBe('/quotes/123'));
  });

  it.each([
    ['Login to Create Quote', 'a.create-quote-trigger'],
    ['Login to Like', 'a.quote-card__login'],
  ])('"%s" on the dashboard: login returns to the dashboard', async (label, selector) => {
    await harness.navigateByUrl('/');
    const quote = { id: 1, author: 'Test input author', text: 'Test input text', likeCount: 0, isLikedByCurrentUser: false };
    http
      .expectOne((request) => request.url === '/api/quotes')
      .flush({ items: [quote], page: 1, size: 20, totalCount: 1 });
    harness.detectChanges();

    const link = page().querySelector<HTMLAnchorElement>(selector)!;
    expect(link.textContent?.trim()).toBe(label);
    link.click();
    await vi.waitFor(() => expect(router.url).toBe('/login?returnUrl=%2F'));
    harness.detectChanges();

    submitLogin().flush(TOKENS);
    await vi.waitFor(() => expect(router.url).toBe('/'));
    harness.detectChanges();
    expect(page().querySelector('.hero__welcome')?.textContent).toContain('Welcome back');
  });

  describe('already signed in when the login page opens', () => {
    async function signIn(): Promise<void> {
      const login = TestBed.inject(AuthService).login('reader@example.com', 'password');
      http.expectOne('/api/auth/login').flush(TOKENS);
      await login;
    }

    it.each(['/', '/quotes/123'])('valid return URL %s: goes there', async (returnUrl) => {
      await signIn();
      await harness.navigateByUrl(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
      await vi.waitFor(() => expect(router.url).toBe(returnUrl));
    });

    it.each(['/login', '/login?returnUrl=https%3A%2F%2Fevil.com', '/login?returnUrl=%2F%2Fevil.com'])(
      '%s: no safe return URL, so it stays and shows who is signed in',
      async (url) => {
        await signIn();
        await harness.navigateByUrl(url);
        await settle();
        expect(router.url).toMatch(/^\/login/);
        expect(page().textContent).toContain('Signed in as');
      },
    );

    it('a session restored while the page is open counts too', async () => {
      TestBed.inject(RefreshTokenStorage).write('stored-refresh');
      const restore = TestBed.inject(AuthService).restoreSession();
      await harness.navigateByUrl('/login?returnUrl=%2F');
      expect(page().textContent).toContain('Restoring your session');

      http.expectOne('/api/auth/refresh').flush(TOKENS);
      await restore;
      await vi.waitFor(() => expect(router.url).toBe('/'));
    });
  });

  it('signed in with Microsoft: stays on the page, as before', async () => {
    const signedIn = signal(false);
    Object.assign(TestBed.inject(EntraAuthService), { isSignedIn: signedIn });
    await harness.navigateByUrl('/login?returnUrl=%2F');
    signedIn.set(true);
    await settle();
    expect(TestBed.inject(AuthService).authMode()).toBe('entra');
    expect(router.url).toBe('/login?returnUrl=%2F');
    expect(page().textContent).toContain('Signed in with Microsoft');
  });

  it('an invalid form still sends nothing', async () => {
    await harness.navigateByUrl('/login?returnUrl=%2Fquotes%2F123');
    page().querySelector('form')!.dispatchEvent(new Event('submit'));
    await settle();
    http.expectNone('/api/auth/login');
    expect(page().textContent).toContain('Email is required.');
  });
});
