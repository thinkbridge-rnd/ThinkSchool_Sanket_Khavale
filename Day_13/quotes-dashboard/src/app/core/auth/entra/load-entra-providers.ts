import { EnvironmentProviders } from '@angular/core';

import { ENTRA_CONFIG_VALUES, EntraConfig, isEntraConfigured } from './entra.config';

/**
 * The Microsoft sign-in providers, for main.ts. Must finish before the app starts, so
 * a cached Microsoft account is restored before the first screen. With placeholder
 * config nothing is downloaded: EntraAuthService then reports 'not-configured'.
 */
export async function loadEntraProviders(
  config: EntraConfig = ENTRA_CONFIG_VALUES,
): Promise<EnvironmentProviders[]> {
  if (!isEntraConfigured(config)) {
    return [];
  }
  const { provideEntraAuth } = await import('./entra.providers');
  return [provideEntraAuth(config)];
}
