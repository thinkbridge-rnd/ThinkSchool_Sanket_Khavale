import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandlerFn,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';

import { SKIP_AUTH } from '../auth/auth-http-context';
import { AuthService } from '../auth/auth.service';
import { EntraAuthService } from '../auth/entra/entra-auth.service';

/**
 * The ONLY place that attaches bearer tokens. It picks the token by auth mode:
 *
 *  - 'anonymous': no token. A protected endpoint answers 401, returned unchanged.
 *  - 'internal' : internal access token from AuthService. On 401: single-flight
 *                 internal refresh (/api/auth/refresh) and ONE retry.
 *  - 'entra'    : Microsoft access token from EntraAuthService (MSAL). On 401:
 *                 MSAL forceRefresh and ONE retry. The internal refresh endpoint
 *                 is never called, and the internal refresh token is never read.
 *
 * Scope rules (both modes):
 *  - Only same-origin `/api/...` URLs get a token. Third-party URLs never do
 *    (MSAL's own calls to Microsoft do not go through HttpClient at all).
 *  - Auth endpoints (`/api/auth/...`) are passed through untouched: no bearer token,
 *    no refresh, no retry. Two independent guards: the SKIP_AUTH flag that
 *    AuthApiService sets, AND the URL itself (see mayCarryBearerToken).
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!mayCarryBearerToken(req)) {
    return next(req);
  }

  const auth = inject(AuthService);
  const entra = inject(EntraAuthService);

  switch (auth.authMode()) {
    case 'internal':
      return sendWithInternalToken(req, next, auth);
    case 'entra':
      return sendWithEntraToken(req, next, entra);
    case 'anonymous':
      return next(req);
  }
};

/** Internal flow (Phase 5): refresh early if about to expire; on 401 single-flight refresh + one retry. */
function sendWithInternalToken(
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
  auth: AuthService,
): Observable<HttpEvent<unknown>> {
  const send = (token: string | null) => next(token ? withBearer(req, token) : req);

  return from(auth.getValidAccessToken()).pipe(
    switchMap((token) =>
      send(token).pipe(
        catchError((error: unknown) => {
          if (token === null || !(error instanceof HttpErrorResponse) || error.status !== 401) {
            return throwError(() => error);
          }
          return from(auth.tokenAfterUnauthorized(token)).pipe(
            switchMap((retryToken) => (retryToken ? send(retryToken) : throwError(() => error))),
          );
        }),
      ),
    ),
  );
}

/**
 * Microsoft flow: MSAL acquireTokenSilent (never a popup from a background request).
 * On 401: ask MSAL for a fresh token (forceRefresh) and retry ONCE, only if it differs.
 */
function sendWithEntraToken(
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
  entra: EntraAuthService,
): Observable<HttpEvent<unknown>> {
  const send = (token: string | null) => next(token ? withBearer(req, token) : req);

  return from(entra.getAccessToken()).pipe(
    switchMap((token) =>
      send(token).pipe(
        catchError((error: unknown) => {
          if (token === null || !(error instanceof HttpErrorResponse) || error.status !== 401) {
            return throwError(() => error);
          }
          return from(entra.getAccessToken({ forceRefresh: true })).pipe(
            switchMap((retryToken) =>
              retryToken && retryToken !== token ? send(retryToken) : throwError(() => error),
            ),
          );
        }),
      ),
    ),
  );
}

const AUTH_ENDPOINTS_PREFIX = '/api/auth/';

/**
 * True only for same-origin QuotesApi requests that are NOT auth endpoints.
 *
 * Auth endpoints are excluded twice:
 *  1. SKIP_AUTH, set by AuthApiService on every auth call.
 *  2. The URL, so a direct HttpClient call to /api/auth/... without SKIP_AUTH is
 *     still protected.
 *
 * The URL check compares the path the backend will actually route, because the
 * backend also routes these spellings to /api/auth/logout (verified with curl):
 * `/api/Auth/logout`, `/api/quotes/../auth/logout`, `/api/%61uth/logout`.
 * So: resolve `..` segments, percent-decode, and ignore case. Anything that
 * cannot be parsed gets no token (fail closed).
 */
function mayCarryBearerToken(req: HttpRequest<unknown>): boolean {
  if (req.context.get(SKIP_AUTH)) return false;
  if (!req.url.startsWith('/api/')) return false; // same-origin API only

  const path = routedPath(req.url);
  return path !== null && path.startsWith('/api/') && !path.startsWith(AUTH_ENDPOINTS_PREFIX);
}

function routedPath(url: string): string | null {
  try {
    // The base is only used to parse a relative URL; it is never requested.
    const { pathname } = new URL(url, 'http://relative.invalid');
    return decodeURIComponent(pathname).toLowerCase();
  } catch {
    return null;
  }
}

function withBearer<T>(req: HttpRequest<T>, token: string): HttpRequest<T> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}
