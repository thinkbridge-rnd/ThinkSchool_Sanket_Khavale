/**
 * AppHeader: anonymous links, signed-in state and logout.
 *
 * The anonymous tests need no backend (no request is made). The signed-in tests
 * use the REAL QuotesApi with QE_TEST_EMAIL / QE_TEST_PASSWORD (SKIPPED without
 * them); revocation is checked by asking the real server to use the old token.
 * The "server could not revoke" case is a real network failure (logout routed
 * to a closed port); that token is then revoked against the real server.
 */
import { HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { testTokens } from '../../../../testing/test-jwt';
import { AuthApiService } from '../../auth/auth-api.service';
import { AuthService } from '../../auth/auth.service';
import { RefreshTokenStorage } from '../../auth/refresh-token-storage';
import { authInterceptor } from '../../interceptors/auth.interceptor';
import { ToastService } from '../toast/toast.service';
import { AppHeader } from './app-header';

const BACKEND = 'http://localhost:5029';
const DEAD_PORT = 'http://localhost:59999';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const EMAIL = env['QE_TEST_EMAIL'] ?? '';
const PASSWORD = env['QE_TEST_PASSWORD'] ?? '';
const haveCredentials = EMAIL.length > 0 && PASSWORD.length > 0;

let logoutUnreachable = false;
const routeTo: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const base = logoutUnreachable && req.url === '/api/auth/logout' ? DEAD_PORT : BACKEND;
  return next(req.clone({ url: base + req.url }));
};

@Component({ template: '' })
class EmptyPage {}

let backendUp = false;
beforeAll(async () => {
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('AppHeader', () => {
  let fixture: ComponentFixture<AppHeader>;
  let el: HTMLElement;
  let auth: AuthService;

  const link = (text: string) =>
    Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.trim() === text) ?? null;
  const logoutButton = () => el.querySelector<HTMLButtonElement>('.app-header__logout');
  const notice = () => el.querySelector('.app-header__notice');
  const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.text);

  async function waitFor(condition: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 400; i++) {
      await fixture.whenStable();
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for: ${what}`);
  }

  beforeEach(async () => {
    logoutUnreachable = false;
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [AppHeader],
      providers: [
        provideRouter([{ path: '', component: EmptyPage }]),
        provideHttpClient(withFetch(), withInterceptors([authInterceptor, routeTo])),
      ],
    });
    auth = TestBed.inject(AuthService);
    await TestBed.inject(Router).navigateByUrl('/');
    fixture = TestBed.createComponent(AppHeader);
    el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  afterEach(async () => {
    logoutUnreachable = false;
    const leftover = TestBed.inject(RefreshTokenStorage).read();
    if (leftover) await firstValueFrom(TestBed.inject(AuthApiService).logout({ refreshToken: leftover })).catch(() => {});
    sessionStorage.clear();
  });

  it('anonymous: brand, navigation with the current page marked, Log in and Register; no Log out', () => {
    const brand = el.querySelector('a.app-header__brand');
    expect(brand?.getAttribute('href')).toBe('/');
    expect(brand?.querySelector('[aria-hidden="true"]')?.textContent).toBe('“'); // decorative mark
    expect(brand?.textContent?.replace('“', '').trim()).toBe('Quotes Explorer');
    const nav = el.querySelector('nav[aria-label="Main"]');
    expect(nav).not.toBeNull();
    expect(nav!.querySelector('a')?.getAttribute('aria-current')).toBe('page');
    expect(link('Collections')).toBeNull();
    expect(link('Log in')?.getAttribute('href')).toBe('/login');
    expect(link('Register')?.getAttribute('href')).toBe('/register');
    expect(logoutButton()).toBeNull();
    expect(el.textContent).not.toContain('Signed in as');
    expect(notice()).toBeNull();
  });

  it('signed in: the navigation also has Collections (test token, no backend)', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AppHeader],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const login = TestBed.inject(AuthService).login('reader@example.com', 'password');
    TestBed.inject(HttpTestingController).expectOne('/api/auth/login').flush(testTokens('1'));
    await login;
    fixture = TestBed.createComponent(AppHeader);
    el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    expect(link('Collections')?.getAttribute('href')).toBe('/collections');
    sessionStorage.clear(); // the test refresh token must not reach the real server below
  });

  it('signed in: shows who is signed in and Log out; Log out revokes on the real server and says so', async (ctx) => {
    if (!backendUp || !haveCredentials) ctx.skip();
    await auth.login(EMAIL, PASSWORD);
    await fixture.whenStable();

    expect(el.querySelector('.app-header__user')?.textContent).toContain(`Signed in as ${EMAIL}`);
    expect(logoutButton()?.textContent?.trim()).toBe('Log out');
    expect(link('Log in')).toBeNull();
    expect(link('Register')).toBeNull();

    const oldRefreshToken = TestBed.inject(RefreshTokenStorage).read()!;
    logoutButton()!.click();
    await waitFor(() => toasts().length > 0, 'logout toast');

    expect(auth.isAuthenticated()).toBe(false);
    expect(link('Log in')).not.toBeNull();
    expect(toasts()).toEqual(['You have logged out successfully.']);
    expect(notice()).toBeNull();
    expect(TestBed.inject(RefreshTokenStorage).read()).toBeNull();

    // Proof from the server: the old refresh token no longer works.
    const reuse = await firstValueFrom(TestBed.inject(AuthApiService).refresh({ refreshToken: oldRefreshToken })).catch(
      (error: unknown) => error,
    );
    expect((reuse as HttpErrorResponse).status).toBe(401);
    console.log('[verify] header logout: toast shown, refresh with old token ->', (reuse as HttpErrorResponse).status);
  });

  it('an old logout warning does not come back after signing in and out elsewhere', async (ctx) => {
    if (!backendUp || !haveCredentials) ctx.skip();
    await auth.login(EMAIL, PASSWORD);
    await fixture.whenStable();
    const refreshToken = TestBed.inject(RefreshTokenStorage).read()!;
    logoutUnreachable = true;
    try {
      logoutButton()!.click();
      await waitFor(() => notice() !== null, 'first logout warning');
    } finally {
      // Revoke the token the failed logout left active, on the real server.
      logoutUnreachable = false;
      await firstValueFrom(TestBed.inject(AuthApiService).logout({ refreshToken }));
    }

    await auth.login(EMAIL, PASSWORD);
    await fixture.whenStable();
    expect(notice()).toBeNull();

    await auth.logout(); // e.g. from the login page, not from the header
    await fixture.whenStable();
    expect(auth.isAuthenticated()).toBe(false);
    expect(notice()).toBeNull();
  });

  it('server unreachable during logout: logged out locally, warning says the session was not revoked', async (ctx) => {
    if (!backendUp || !haveCredentials) ctx.skip();
    await auth.login(EMAIL, PASSWORD);
    await fixture.whenStable();
    const refreshToken = TestBed.inject(RefreshTokenStorage).read()!;

    logoutUnreachable = true;
    try {
      logoutButton()!.click();
      await waitFor(() => notice() !== null, 'logout warning');

      expect(auth.isAuthenticated()).toBe(false);
      expect(notice()?.classList.contains('alert--warning')).toBe(true);
      expect(notice()?.textContent).toContain('the server could not revoke your session');
      expect(notice()?.textContent).toContain('Cannot reach the server');

      el.querySelector<HTMLButtonElement>('.app-header__dismiss')!.click();
      await fixture.whenStable();
      expect(notice()).toBeNull();
    } finally {
      // Revoke the token the failed logout left active, on the real server.
      logoutUnreachable = false;
      await firstValueFrom(TestBed.inject(AuthApiService).logout({ refreshToken }));
    }
  });
});
