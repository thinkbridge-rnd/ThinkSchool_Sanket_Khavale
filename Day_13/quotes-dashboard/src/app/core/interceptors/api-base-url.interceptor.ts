import { HttpInterceptorFn } from '@angular/common/http';
import { InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';

/** Origin that serves /api, without a trailing slash. Empty = same origin (development proxy). */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => environment.apiBaseUrl,
});

/**
 * Sends relative `/api/...` requests to API_BASE_URL. Every other URL is untouched.
 *
 * It must be registered LAST. authInterceptor attaches tokens only to relative
 * `/api/` URLs, so it has to run before the URL becomes absolute. Being last also
 * means that retries and the resend after a token refresh pass through here again.
 */
export const apiBaseUrlInterceptor: HttpInterceptorFn = (req, next) => {
  const baseUrl = inject(API_BASE_URL);
  return next(
    baseUrl && req.url.startsWith('/api/') ? req.clone({ url: `${baseUrl}${req.url}` }) : req,
  );
};
