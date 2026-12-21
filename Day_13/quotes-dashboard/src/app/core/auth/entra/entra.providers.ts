import { EnvironmentProviders, Provider, makeEnvironmentProviders } from '@angular/core';
import { MSAL_INSTANCE, MsalBroadcastService, MsalService } from '@azure/msal-angular';
import {
  BrowserCacheLocation,
  IPublicClientApplication,
  LogLevel,
  PublicClientApplication,
} from '@azure/msal-browser';

import { ENTRA_CONFIG, ENTRA_CONFIG_VALUES, EntraConfig, isEntraConfigured } from './entra.config';

/**
 * Registers Microsoft Entra sign-in for a standalone, zoneless app.
 *
 * - Always provides ENTRA_CONFIG.
 * - Registers MSAL (instance, MsalService, MsalBroadcastService) ONLY when the
 *   config is complete. With placeholders, MSAL is never created, nothing talks to
 *   Microsoft, and EntraAuthService reports 'not-configured'.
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
