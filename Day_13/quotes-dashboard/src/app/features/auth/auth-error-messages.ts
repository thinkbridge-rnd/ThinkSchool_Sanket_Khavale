import { HttpErrorResponse } from '@angular/common/http';

import { AuthModeConflictError } from '../../core/auth/auth.service';
import { EntraAuthError } from '../../core/auth/entra/entra-errors';
import { describeApiError } from '../../core/http/api-error';

/** User-facing message for a failed POST /api/auth/login. */
export function loginErrorMessage(error: unknown): string {
  if (error instanceof AuthModeConflictError) {
    return error.message;
  }
  if (error instanceof HttpErrorResponse && error.status === 401) {
    // The backend returns the same 401 for an unknown email and a wrong password.
    return 'Incorrect email or password.';
  }
  return describeApiError(error);
}

/** User-facing message for a failed POST /api/auth/register. */
export function registerErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 401:
        // The backend also returns 401 when no registration secret is configured on the server.
        return 'The registration secret was not accepted. Ask the administrator for a valid secret.';
      case 429:
        return 'Too many registration attempts from this network. Wait a minute and try again.';
    }
  }
  // 400 validation messages and the 409 "already registered" message come from the backend.
  return describeApiError(error);
}

/** User-facing message for a failed Microsoft sign-in / token popup. Never includes tokens. */
export function microsoftErrorMessage(error: unknown): string {
  if (error instanceof EntraAuthError || error instanceof AuthModeConflictError) {
    return error.message;
  }
  return 'Microsoft sign-in failed.';
}
