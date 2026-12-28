/**
 * Reads the payload of a JWT for DISPLAY purposes only (e.g. the signed-in email).
 *
 * This does NOT verify the signature and must never be used for an
 * authorization decision. The backend validates every token it receives.
 */
export function readJwtClaims(token: string): Record<string, unknown> | null {
  const payload = token.split('.')[1];
  if (!payload) {
    return null;
  }

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));

    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The `email` claim the backend puts in internal access tokens (TokenService.cs). */
export function readEmailClaim(token: string): string | null {
  const email = readJwtClaims(token)?.['email'];
  return typeof email === 'string' ? email : null;
}

/** The backend's `User.Id` is a C# int. */
const MAX_USER_ID = 2_147_483_647;

/**
 * The database user id from the `sub` claim, or null unless it is a positive integer
 * written the way the backend writes it (digits only, no leading zero).
 *
 * Used only to keep each user's data apart in this browser. It is not verified and must
 * never decide what someone may do: the backend checks the token on every request.
 */
export function readUserIdClaim(token: string): number | null {
  const subject = readJwtClaims(token)?.['sub'];
  if (typeof subject !== 'string' || !/^[1-9]\d{0,9}$/.test(subject)) {
    return null;
  }
  const id = Number(subject);
  return id <= MAX_USER_ID ? id : null;
}
