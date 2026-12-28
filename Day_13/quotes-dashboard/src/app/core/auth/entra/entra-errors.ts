/** What went wrong with a Microsoft sign-in or token request, in app terms. */
export type EntraErrorCode =
  | 'not-configured'
  | 'cancelled'
  | 'popup-blocked'
  | 'in-progress'
  | 'interaction-required'
  | 'timed-out'
  | 'failed';

/** Error thrown by EntraAuthService. `message` is safe to show; it never contains tokens. */
export class EntraAuthError extends Error {
  constructor(
    readonly code: EntraErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EntraAuthError';
  }
}
