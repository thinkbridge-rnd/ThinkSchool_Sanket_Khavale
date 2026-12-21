import {
  AuthError,
  BrowserAuthError,
  BrowserAuthErrorCodes,
  InteractionRequiredAuthError,
} from '@azure/msal-browser';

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

/** Maps MSAL's real error types/codes (msal-browser v5) to an app error with a user-facing message. */
export function toEntraAuthError(error: unknown): EntraAuthError {
  if (error instanceof EntraAuthError) {
    return error;
  }

  if (error instanceof InteractionRequiredAuthError) {
    return new EntraAuthError('interaction-required', 'Your Microsoft session needs you to sign in again.');
  }

  if (error instanceof BrowserAuthError) {
    switch (error.errorCode) {
      case BrowserAuthErrorCodes.userCancelled:
        return new EntraAuthError('cancelled', 'Microsoft sign-in was cancelled.');
      case BrowserAuthErrorCodes.popupWindowError:
      case BrowserAuthErrorCodes.emptyWindowError:
        return new EntraAuthError(
          'popup-blocked',
          'The Microsoft sign-in window could not open. Allow pop-ups for this site and try again.',
        );
      case BrowserAuthErrorCodes.interactionInProgress:
        return new EntraAuthError('in-progress', 'A Microsoft sign-in window is already open.');
      case BrowserAuthErrorCodes.timedOut:
        return new EntraAuthError(
          'timed-out',
          'The Microsoft sign-in window did not respond. Check that the redirect URI points to /auth/redirect.',
        );
    }
  }

  if (error instanceof AuthError) {
    // errorCode is a short identifier such as "invalid_client"; no tokens or PII.
    return new EntraAuthError('failed', `Microsoft sign-in failed (${error.errorCode}).`);
  }

  return new EntraAuthError('failed', 'Microsoft sign-in failed.');
}
