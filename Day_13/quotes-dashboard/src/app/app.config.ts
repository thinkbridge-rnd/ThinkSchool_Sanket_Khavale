import {
  APP_BOOTSTRAP_LISTENER,
  ApplicationConfig,
  Injector,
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
import { apiBaseUrlInterceptor } from './core/interceptors/api-base-url.interceptor';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { retryInterceptor } from './core/interceptors/retry.interceptor';
import { CollectionSnapshotStorage } from './features/collections/state/collection-snapshot.storage';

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
    // apiBaseUrlInterceptor must stay last: the others rely on relative /api URLs.
    provideHttpClient(
      withFetch(),
      withInterceptors([authInterceptor, retryInterceptor, apiBaseUrlInterceptor]),
    ),
    // Before the first screen renders, turn a stored refresh token back into a session.
    provideAppInitializer(() => inject(AuthService).restoreSession()),
    // Start MSAL and restore a cached Microsoft account (no-op when not configured).
    // main.ts adds the MSAL providers, because they are loaded only when configured.
    provideAppInitializer(() => inject(EntraAuthService).initialize()),
    // Started with the app, so signing out on any page deletes that user's saved collection.
    {
      provide: APP_BOOTSTRAP_LISTENER,
      multi: true,
      useFactory: () => {
        const injector = inject(Injector);
        return () => void injector.get(CollectionSnapshotStorage);
      },
    },
  ],
};
