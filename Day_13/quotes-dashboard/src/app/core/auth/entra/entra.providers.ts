import { EnvironmentProviders, Provider, inject, makeEnvironmentProviders } from '@angular/core';
import { MSAL_INSTANCE, MsalBroadcastService, MsalService } from '@azure/msal-angular';
import {
  BrowserCacheLocation,
  IPublicClientApplication,
  InteractionRequiredAuthError,
  LogLevel,
  PublicClientApplication,
} from '@azure/msal-browser';

import { ENTRA_CONFIG, ENTRA_CONFIG_VALUES, EntraConfig, isEntraConfigured } from './entra.config';
import { ENTRA_MSAL, EntraMsal } from './entra-msal';
import { toEntraAuthError } from './entra-msal-errors';

/**
 * Registers Microsoft Entra sign-in for a standalone, zoneless app.
 *
 * - Always provides ENTRA_CONFIG.
 * - Registers MSAL (instance, MsalService, MsalBroadcastService) ONLY when the
 *   config is complete. With placeholders, MSAL is never created, nothing talks to
 *   Microsoft, and EntraAuthService reports 'not-configured'.
 *
 * Importing this file pulls in the whole MSAL library, so the app loads it through
 * load-entra-providers.ts.
 *
 * MsalInterceptor and MsalGuard are intentionally not used: the app's own
 * authInterceptor decides which token (internal or Entra) a request gets, so
 * there is exactly one place that attaches bearer tokens.
 */
export function provideEntraAuth(config: EntraConfig = ENTRA_CONFIG_VALUES): EnvironmentProviders {
  const providers: Provider[] = [{ provide: ENTRA_CONFIG, useValue: config }];

  if (isEntraConfigured(config)) {
    providers.push(
      { provide: MSAL_INSTANCE, useFactory: () => createMsalInstance(config) },
      MsalService,
      MsalBroadcastService,
      {
        provide: ENTRA_MSAL,
        useFactory: (): EntraMsal => ({
          service: inject(MsalService),
          broadcast: inject(MsalBroadcastService),
          toEntraAuthError,
          isInteractionRequired: (error) => error instanceof InteractionRequiredAuthError,
        }),
      },
    );
  }

  return makeEnvironmentProviders(providers);
}

function createMsalInstance(config: EntraConfig): IPublicClientApplication {
  return new PublicClientApplication({
    auth: {
      clientId: config.spaClientId,
      // Single tenant: the backend only accepts tokens issued by this tenant.
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: config.redirectUri,
      postLogoutRedirectUri: config.redirectUri,
    },
    cache: {
      // Same storage choice as the internal refresh token: per tab, cleared on close,
      // readable by any script on this origin (XSS risk applies equally).
      cacheLocation: BrowserCacheLocation.SessionStorage,
    },
    system: {
      loggerOptions: {
        piiLoggingEnabled: false,
        logLevel: LogLevel.Warning,
      },
    },
  });
}
