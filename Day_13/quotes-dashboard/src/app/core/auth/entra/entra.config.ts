import { InjectionToken } from '@angular/core';

/**
 * Microsoft Entra ID settings for this Angular SPA.
 *
 * None of these values are secrets (every SPA ships them to the browser), but
 * they MUST come from the real Azure app registrations. The placeholders below
 * mean "not configured": Microsoft sign-in is disabled and MSAL is not created.
 * See docs/entra-setup.md for where each value comes from.
 *
 * There is deliberately NO client secret here: a browser app is a public client
 * and uses Authorization Code + PKCE.
 */

/**
 * The path that receives Microsoft's popup response. main.ts runs only the MSAL
 * redirect bridge on this path (it never boots the Angular app there), which is
 * what MSAL Browser v5 needs to pass the popup result back to the main window.
 */
export const ENTRA_REDIRECT_PATH = '/auth/redirect';

export interface EntraConfig {
  /** Directory (tenant) ID. Must be the tenant the API trusts (backend `Entra:TenantId`). */
  readonly tenantId: string;
  /** Application (client) ID of the SPA app registration. NOT the API's client ID. */
  readonly spaClientId: string;
  /**
   * Delegated scope(s) the API app registration exposes, e.g. `api://<api-client-id>/access_as_user`.
   * The resulting access token's `aud` must equal backend `Entra:Audience`.
   */
  readonly apiScopes: readonly string[];
  /** Absolute URL ending in /auth/redirect, registered as an SPA redirect URI. */
  readonly redirectUri: string;
}

/** Current values. Replace the placeholders with values from Azure; see docs/entra-setup.md. */
export const ENTRA_CONFIG_VALUES: EntraConfig = {
  tenantId: 'ENTRA_TENANT_ID_PLACEHOLDER',
  spaClientId: 'ENTRA_SPA_CLIENT_ID_PLACEHOLDER',
  apiScopes: ['ENTRA_API_SCOPE_PLACEHOLDER'],
  redirectUri: 'ENTRA_REDIRECT_URI_PLACEHOLDER',
};

/** DI token so tests (and provideEntraAuth) can supply a different config. */
export const ENTRA_CONFIG = new InjectionToken<EntraConfig>('ENTRA_CONFIG', {
  providedIn: 'root',
  factory: () => ENTRA_CONFIG_VALUES,
});

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lists what is missing or wrong, by setting NAME (never by value).
 * An empty list means Microsoft sign-in can be enabled.
 */
export function entraConfigProblems(config: EntraConfig): string[] {
  const problems: string[] = [];

  if (!GUID.test(config.tenantId)) {
    problems.push('tenantId: set the Directory (tenant) ID (a GUID).');
  }

  if (!GUID.test(config.spaClientId)) {
    problems.push("spaClientId: set the SPA app registration's Application (client) ID (a GUID).");
  }

  if (config.apiScopes.length === 0 || !config.apiScopes.every(isScopeUri)) {
    problems.push('apiScopes: set the API scope, e.g. api://<api-client-id>/access_as_user.');
  } else if (
    GUID.test(config.spaClientId) &&
    config.apiScopes.some((scope) => scope.toLowerCase().includes(config.spaClientId.toLowerCase()))
  ) {
    // Guards the classic mistake of requesting a token for the SPA itself.
    problems.push('apiScopes: the scope must belong to the API app registration, not the SPA (it contains spaClientId).');
  }

  if (!isRedirectUri(config.redirectUri)) {
    problems.push(`redirectUri: set an absolute http(s) URL whose path is ${ENTRA_REDIRECT_PATH}.`);
  }

  return problems;
}

export function isEntraConfigured(config: EntraConfig): boolean {
  return entraConfigProblems(config).length === 0;
}

/** `<application ID URI>/<scope name>`, e.g. api://.../access_as_user. */
function isScopeUri(scope: string): boolean {
  return /^\S+\/[A-Za-z0-9._-]+$/.test(scope) && !/placeholder/i.test(scope);
}

function isRedirectUri(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.pathname === ENTRA_REDIRECT_PATH;
  } catch {
    return false;
  }
}
