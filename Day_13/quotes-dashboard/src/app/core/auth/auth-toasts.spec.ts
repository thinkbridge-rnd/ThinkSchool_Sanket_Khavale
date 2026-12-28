/**
 * Login and logout success toasts, in the whole app shell (header, login page, toast
 * region) on its real routes with controlled HTTP (test inputs, not backend data).
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { App } from '../../app';
import { routes } from '../../app.routes';
import { ToastService } from '../layout/toast/toast.service';
import { AuthService } from './auth.service';
import { EntraAuthService } from './entra/entra-auth.service';
import { RefreshTokenStorage } from './refresh-token-storage';

const TOKENS = { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 };
const LOGGED_IN = 'You have logged in successfully.';
const LOGGED_OUT = 'You have logged out successfully.';

describe('Login and logout toasts', () => {
  let fixture: ComponentFixture<App>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthService;
  let service: ToastService;
  let microsoftSignedIn: WritableSignal<boolean>;

  const toasts = () => Array.from(el.querySelectorAll('app-toast-region .toast__message'), (t) => t.textContent?.trim());
  const toastStyle = () => Array.from(el.querySelector('app-toast-region .toast')?.classList ?? []);
  const headerNotice = () => el.querySelector('.app-header__notice');
  const headerLogout = () => el.querySelector<HTMLButtonElement>('.app-header__logout')!;
  const pageLogout = () =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('app-login-page button')).find(
      (button) => button.textContent?.trim() === 'Log out',
    )!;

  /** Lets promises and navigations finish, then renders. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fixture.whenStable();
  }

  async function open(url: string): Promise<void> {
    await router.navigateByUrl(url);
    await settle();
  }

  function submitLogin() {
    for (const [selector, value] of [
      ['#login-email', 'reader@example.com'],
      ['#login-password', 'correct horse'],
    ]) {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    el.querySelector('app-login-page form')!.dispatchEvent(new Event('submit'));
    return http.expectOne('/api/auth/login');
  }

  /** A session that did not come from the login form, so it shows no toast itself. */
  async function signIn(): Promise<void> {
    const login = auth.login('reader@example.com', 'password');
    http.expectOne('/api/auth/login').flush(TOKENS);
    await login;
    await settle();
    expect(toasts()).toEqual([]);
  }

  beforeEach(async () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    // Before anything reads the auth state: Microsoft is not configured in tests.
    microsoftSignedIn = signal(false);
    Object.assign(TestBed.inject(EntraAuthService), {
      isSignedIn: microsoftSignedIn,
      signOut: () => {
        microsoftSignedIn.set(false);
        return Promise.resolve({ kind: 'microsoft-signed-out' });
      },
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthService);
    service = TestBed.inject(ToastService);
    fixture = TestBed.createComponent(App);
    el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  afterEach(() => sessionStorage.clear());

  describe('login', () => {
    it.each([
      ['/login', '/login'],
      ['/login?returnUrl=%2F', '/'],
      ['/login?returnUrl=%2Fquotes%2F1', '/quotes/1'],
    ])('from %s: one toast, and the page is then %s', async (from, to) => {
      await open(from);
      submitLogin().flush(TOKENS);
      await vi.waitFor(() => expect(router.url).toBe(to), { timeout: 4_000 });
      await settle();

      expect(toasts()).toEqual([LOGGED_IN]);
      expect(toastStyle()).toContain('alert--success');
      expect(headerNotice()).toBeNull();
    });

    it('failed login: no toast', async () => {
      await open('/login');
      submitLogin().flush(null, { status: 401, statusText: 'Unauthorized' });
      await settle();

      expect(el.querySelector('app-login-page [role="alert"]')).not.toBeNull();
      expect(service.toasts()).toEqual([]);
    });

    it('session restored after a reload: no toast, nobody just logged in', async () => {
      TestBed.inject(RefreshTokenStorage).write('stored-refresh');
      const restore = auth.restoreSession();
      http.expectOne('/api/auth/refresh').flush(TOKENS);
      await restore;
      await open('/login?returnUrl=%2F');

      await vi.waitFor(() => expect(router.url).toBe('/'), { timeout: 4_000 });
      expect(service.toasts()).toEqual([]);
    });
  });

  describe('logout', () => {
    it.each([
      ['the header', headerLogout],
      ['the login page', pageLogout],
    ])('from %s: one toast even on a double click, no message left on the page', async (_, button) => {
      await open('/login');
      await signIn();
      const target = button();
      target.click();
      target.click();
      http.expectOne('/api/auth/logout').flush(null);
      await settle();

      expect(auth.isAuthenticated()).toBe(false);
      expect(toasts()).toEqual([LOGGED_OUT]);
      expect(toastStyle()).toContain('alert--info');
      expect(headerNotice()).toBeNull();
      expect(el.querySelector('app-login-page .alert')).toBeNull();
    });

    it.each([
      ['the header', headerLogout, '.app-header__notice'],
      ['the login page', pageLogout, 'app-login-page .alert--warning'],
    ])('from %s, not revoked by the server: the warning stays, no success toast', async (_, button, warning) => {
      await open('/login');
      await signIn();
      button().click();
      http.expectOne('/api/auth/logout').flush(null, { status: 500, statusText: 'Server Error' });
      await settle();

      expect(el.querySelector(warning)?.textContent).toContain('the server could not revoke your session');
      expect(service.toasts()).toEqual([]);
    });

    describe('while reading a quote', () => {
      beforeEach(async () => {
        await signIn();
        await open('/quotes/1');
        http.expectOne('/api/quotes/1').flush({
          id: 1,
          author: 'Test input author',
          text: 'Test input text',
          likeCount: 2,
          isLikedByCurrentUser: true,
        });
        await settle();
        expect(el.querySelector('app-quote-detail-page')?.textContent).toContain('Test input text');
      });

      it('goes to the dashboard, the quote is gone and the toast is still there', async () => {
        headerLogout().click();
        http.expectOne('/api/auth/logout').flush(null);
        await vi.waitFor(() => expect(router.url).toBe('/'), { timeout: 4_000 });
        await settle();

        expect(el.querySelector('app-quote-detail-page')).toBeNull();
        expect(el.querySelector('#dashboard-title')).not.toBeNull();
        expect(toasts()).toEqual([LOGGED_OUT]);
        expect(auth.isAuthenticated()).toBe(false);
        expect(TestBed.inject(RefreshTokenStorage).read()).toBeNull();

        await open('/quotes/1'); // e.g. the browser's Back button
        expect(router.url).toBe('/login?returnUrl=%2Fquotes%2F1');
      });

      it('not revoked by the server: also leaves the quote, and the warning is still there', async () => {
        headerLogout().click();
        http.expectOne('/api/auth/logout').flush(null, { status: 500, statusText: 'Server Error' });
        await vi.waitFor(() => expect(router.url).toBe('/'), { timeout: 4_000 });
        await settle();

        expect(el.querySelector('app-quote-detail-page')).toBeNull();
        expect(headerNotice()?.textContent).toContain('the server could not revoke your session');
        expect(service.toasts()).toEqual([]);
      });
    });

    it('expired session: no "logged out successfully"', async () => {
      await signIn();
      const refresh = auth.refreshAccessToken().catch(() => {});
      http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
      await refresh;
      await settle();

      expect(auth.isAuthenticated()).toBe(false);
      expect(service.toasts()).toEqual([]);
    });
  });

  it('Microsoft sign-in and sign-out: no toast, same messages as before', async () => {
    await open('/login');
    microsoftSignedIn.set(true);
    await settle();
    expect(el.querySelector('app-login-page')?.textContent).toContain('Signed in with Microsoft');

    headerLogout().click();
    await settle();
    expect(headerNotice()?.textContent).toContain('You have been signed out of Microsoft.');
    expect(service.toasts()).toEqual([]);
  });
});
