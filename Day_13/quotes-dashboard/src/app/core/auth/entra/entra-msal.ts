import { InjectionToken } from '@angular/core';
import type { MsalBroadcastService, MsalService } from '@azure/msal-angular';

import type { EntraAuthError } from './entra-errors';

/**
 * Everything EntraAuthService needs from MSAL at run time. This file imports MSAL as
 * types only: the library is about half of the JavaScript, so it is downloaded only
 * when Microsoft sign-in is configured (see load-entra-providers.ts).
 */
export interface EntraMsal {
  readonly service: MsalService;
  readonly broadcast: MsalBroadcastService;
  readonly toEntraAuthError: (error: unknown) => EntraAuthError;
  readonly isInteractionRequired: (error: unknown) => boolean;
}

/** Provided by provideEntraAuth(), and only when Entra is configured. */
export const ENTRA_MSAL = new InjectionToken<EntraMsal>('ENTRA_MSAL');
