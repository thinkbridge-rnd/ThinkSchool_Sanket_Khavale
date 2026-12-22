/**
 * Registration against the REAL QuotesApi.
 *
 * The backend has NO `Registration:Secret` configured (checked in Phase 1), so
 * it cannot create an account in this environment. These tests prove the
 * validation and rejection paths only. No account is created.
 *
 * Finding (Phase 5): the 400 messages come from .NET 10 `AddValidation()`
 * (DataAnnotations on RegisterRequest), which runs BEFORE the endpoint's own
 * checks. So the hand-written messages in AuthEndpointExtensions.cs are not
 * what the client receives, and error keys are PascalCase (`Email`, `Password`).
 *
 * Rate limit: the backend allows 5 register calls per minute per IP. This file
 * makes 3, so do not re-run it more than once a minute.
 */
import { HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';

import { registerErrorMessage } from '../../features/auth/auth-error-messages';
import { describeApiError } from '../http/api-error';
import { authInterceptor } from '../interceptors/auth.interceptor';
import { AuthService } from './auth.service';

const BACKEND = 'http://localhost:5029';
const routeTo: HttpInterceptorFn = (req, next) =>
  next(req.url.startsWith('/api/') ? req.clone({ url: BACKEND + req.url }) : req);

let backendUp = false;
beforeAll(async () => {
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('AuthService.register (integration, real backend)', () => {
  let auth: AuthService;
  // A unique address that is never actually created (every call below is rejected).
  const email = `qe-phase5-${Date.now()}@example.com`;

  beforeEach((ctx) => {
    if (!backendUp) ctx.skip();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch(), withInterceptors([authInterceptor, routeTo]))],
    });
    auth = TestBed.inject(AuthService);
  });

  const attempt = (e: string, p: string, s: string) =>
    auth.register(e, p, s).then(
      () => null,
      (error: unknown) => error as HttpErrorResponse,
    );

  it('invalid email -> 400 with the backend message', async () => {
    const error = await attempt('not-an-email', 'password123', 'any');
    expect(error?.status).toBe(400);
    expect(error?.error?.errors).toEqual({ Email: ['The Email field is not a valid e-mail address.'] });
    expect(describeApiError(error)).toBe('The Email field is not a valid e-mail address.');
    console.log('[verify] register invalid email ->', error?.status, describeApiError(error));
  });

  it('password shorter than 8 -> 400 with the backend message', async () => {
    const error = await attempt(email, 'short', 'any');
    expect(error?.status).toBe(400);
    expect(error?.error?.errors).toEqual({
      Password: ["The field Password must be a string or array type with a minimum length of '8'."],
    });
    console.log('[verify] register short password ->', error?.status, describeApiError(error));
  });

  it('valid input with a wrong/unconfigured secret -> 401, never treated as success', async () => {
    const error = await attempt(email, 'password123', 'not-the-secret');
    expect(error?.status).toBe(401);
    expect(auth.isAuthenticated()).toBe(false);
    console.log('[verify] register wrong secret ->', error?.status, '|', registerErrorMessage(error));
  });
});
