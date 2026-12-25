import { TestBed } from '@angular/core/testing';

import { ENTRA_MSAL } from './entra-msal';
import { EntraAuthService } from './entra-auth.service';
import { EntraConfig } from './entra.config';
import { loadEntraProviders } from './load-entra-providers';

/** Obviously fake, well-formed values (not configuration). */
const TEST_CONFIG: EntraConfig = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  spaClientId: '22222222-2222-2222-2222-222222222222',
  apiScopes: ['api://33333333-3333-3333-3333-333333333333/access_as_user'],
  redirectUri: 'http://localhost:4200/auth/redirect',
};

describe('loadEntraProviders', () => {
  it('placeholders (the committed config): no providers, Microsoft sign-in is "not-configured"', async () => {
    const providers = await loadEntraProviders();
    expect(providers).toEqual([]);

    TestBed.configureTestingModule({ providers });
    expect(TestBed.inject(ENTRA_MSAL, null, { optional: true })).toBeNull();
    const entra = TestBed.inject(EntraAuthService);
    expect(entra.status()).toBe('not-configured');
    expect(entra.busy()).toBe(false);
    expect(entra.configProblems.length).toBe(4);
  });

  it('valid config: MSAL is registered and waiting to start', async () => {
    TestBed.configureTestingModule({ providers: await loadEntraProviders(TEST_CONFIG) });

    expect(TestBed.inject(ENTRA_MSAL, null, { optional: true })).not.toBeNull();
    expect(TestBed.inject(EntraAuthService).status()).toBe('initializing');
  });
});
