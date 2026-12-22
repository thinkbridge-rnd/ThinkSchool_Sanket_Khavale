/**
 * Entra config validation. The GUIDs below are obviously fake test inputs
 * (1111…/2222…), not configuration: the real values come from Azure.
 */
import { ENTRA_CONFIG_VALUES, EntraConfig, entraConfigProblems, isEntraConfigured } from './entra.config';

const WELL_FORMED: EntraConfig = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  spaClientId: '22222222-2222-2222-2222-222222222222',
  apiScopes: ['api://33333333-3333-3333-3333-333333333333/access_as_user'],
  redirectUri: 'http://localhost:4200/auth/redirect',
};

describe('Entra config', () => {
  it('the committed values are placeholders, so Microsoft sign-in is disabled', () => {
    const problems = entraConfigProblems(ENTRA_CONFIG_VALUES);

    expect(isEntraConfigured(ENTRA_CONFIG_VALUES)).toBe(false);
    expect(problems.map((p) => p.split(':')[0])).toEqual(['tenantId', 'spaClientId', 'apiScopes', 'redirectUri']);
    console.log('[verify] committed Entra config problems:', problems);
  });

  it('accepts a complete, well-formed config', () => {
    expect(entraConfigProblems(WELL_FORMED)).toEqual([]);
    expect(isEntraConfigured(WELL_FORMED)).toBe(true);
  });

  it('rejects a scope that belongs to the SPA itself (API audience is not the SPA client ID)', () => {
    const problems = entraConfigProblems({
      ...WELL_FORMED,
      apiScopes: [`api://${WELL_FORMED.spaClientId}/access_as_user`],
    });
    expect(problems).toEqual([
      'apiScopes: the scope must belong to the API app registration, not the SPA (it contains spaClientId).',
    ]);
  });

  it('requires the redirect URI path to be /auth/redirect (the MSAL redirect bridge page)', () => {
    expect(entraConfigProblems({ ...WELL_FORMED, redirectUri: 'http://localhost:4200/' })).toEqual([
      'redirectUri: set an absolute http(s) URL whose path is /auth/redirect.',
    ]);
    expect(entraConfigProblems({ ...WELL_FORMED, redirectUri: '/auth/redirect' })).toHaveLength(1);
  });

  it('reports setting names only, never the configured values', () => {
    const problems = entraConfigProblems({ ...WELL_FORMED, tenantId: 'not-a-guid-value', apiScopes: [] });
    expect(problems.join(' ')).not.toContain('not-a-guid-value');
    expect(problems.join(' ')).not.toContain(WELL_FORMED.spaClientId);
  });
});
