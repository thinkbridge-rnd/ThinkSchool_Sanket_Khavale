import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter, withViewTransitions } from '@angular/router';

import { routes } from './app.routes';
import { AuthService } from './core/auth/auth.service';
import { EntraAuthService } from './core/auth/entra/entra-auth.service';
import { provideEntraAuth } from './core/auth/entra/entra.providers';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { retryInterceptor } from './core/interceptors/retry.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Angular 21 is zoneless by default; declared explicitly so the choice is visible.
    provideZonelessChangeDetection(),
    // Cross-fades between pages (see styles.scss). Browsers without View Transitions just navigate.
    provideRouter(routes, withViewTransitions({ skipInitialTransition: true })),
    // Registers HttpClient for inject(HttpClient). withFetch() uses the browser Fetch API.
    // authInterceptor attaches the internal OR the Microsoft access token, by auth mode.
    // retryInterceptor comes second, so authInterceptor still handles every 401.
    provideHttpClient(withFetch(), withInterceptors([authInterceptor, retryInterceptor])),
    // Microsoft Entra (MSAL). With placeholder config, MSAL is not registered at all.
    provideEntraAuth(),
    // Before the first screen renders, turn a stored refresh token back into a session.
    provideAppInitializer(() => inject(AuthService).restoreSession()),
    // Start MSAL and restore a cached Microsoft account (no-op when not configured).
    provideAppInitializer(() => inject(EntraAuthService).initialize()),
  ],
};
