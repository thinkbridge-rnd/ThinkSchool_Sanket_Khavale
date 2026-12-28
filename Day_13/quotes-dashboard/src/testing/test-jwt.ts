/**
 * TEST ONLY: unsigned tokens in the shape the backend issues, so AuthService can read their
 * claims. No server would accept them. Not imported by the app, so never bundled.
 */
import { TokenResponse } from '../app/core/models/auth.models';

export function testJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode(claims)}.test-signature`;
}

/** The body of a login or refresh answer for the user with this `sub`. */
export function testTokens(sub: unknown): TokenResponse {
  return {
    access_token: testJwt({ sub, email: `user-${sub}@example.com` }),
    refresh_token: `test-refresh-${sub}`,
    expires_in: 900,
  };
}
