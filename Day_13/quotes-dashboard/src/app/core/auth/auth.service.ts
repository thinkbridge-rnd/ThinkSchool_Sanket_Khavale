import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { describeApiError } from '../http/api-error';
import { RegisterResponse, TokenResponse } from '../models/auth.models';
import { AuthApiService } from './auth-api.service';
import { EntraAuthService, EntraSignOutResult } from './entra/entra-auth.service';
import { readEmailClaim, readUserIdClaim } from './jwt-claims';
import { RefreshTokenStorage } from './refresh-token-storage';

/**
 * Who is calling the API. At most one sign-in is active at a time:
 *  - 'internal': email/password session (tokens from /api/auth/*)
 *  - 'entra':    Microsoft Entra session (tokens from MSAL)
 */
export type AuthMode = 'anonymous' | 'internal' | 'entra';

/** Why the last internal session ended: the user signed out, or the server rejected the refresh. */
export type SessionEnd = 'signed-out' | 'expired';

/** Result of logout(). Local state is cleared in every case. */
export type LogoutResult =
  | { kind: 'revoked' }
  | { kind: 'nothing-to-revoke' }
  | { kind: 'revoke-failed'; message: string }
  | EntraSignOutResult;

/** Thrown when a second sign-in is attempted while the other kind is active. */
export class AuthModeConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthModeConflictError';
  }
}

/** Internal (email/password) session. Lives only in memory. */
interface InternalSession {
  accessToken: string;
  /** Epoch ms when the access token expires, from `expires_in`. */
  expiresAt: number;
  /** From the token's `email` claim; display only. */
  email: string | null;
  /** From the token's `sub` claim; null when it is not a database user id. */
  userId: number | null;
}

/** Refresh this long before `expires_in` runs out, so a request never leaves with a dying token. */
const EXPIRY_MARGIN_MS = 30_000;

/** Thrown when a refresh finishes after the user already logged out. */
export class SessionEndedError extends Error {
  constructor() {
    super('The session ended while the token was being refreshed.');
    this.name = 'SessionEndedError';
  }
}

/**
 * The single owner of internal authentication state and the token lifecycle,
 * and the one place that decides which sign-in (internal or Microsoft) is active.
 *
 * Token placement (internal):
 *  - access token  -> memory only (this signal); lost on reload, by design.
 *  - refresh token -> sessionStorage (RefreshTokenStorage); used to restore after reload.
 *
 * Only this service reads the internal refresh token, and it only ever sends it
 * to the internal /api/auth/refresh and /api/auth/logout endpoints. Microsoft
 * sign-in is delegated to EntraAuthService, which never touches these.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApiService);
  private readonly storage = inject(RefreshTokenStorage);
  private readonly entra = inject(EntraAuthService);

  // --- state ------------------------------------------------------------------
  private readonly _session = signal<InternalSession | null>(null);
  private readonly _restoring = signal(false);
  /** Why the last session ended unexpectedly (e.g. refresh rejected). Shown on the login page. */
  private readonly _sessionError = signal<string | null>(null);
  private readonly _sessionEnd = signal<SessionEnd | null>(null);

  /**
   * The one in-flight refresh of the CURRENT session, shared by every caller (single flight).
   * Detached by clearSession(); only the refresh that owns this slot may clear it.
   */
  private refreshInFlight: Promise<string> | null = null;
  /** Incremented whenever the session is cleared, so late refresh results can be discarded. */
  private sessionGeneration = 0;

  // --- public read-only state --------------------------------------------------
  readonly authMode = computed<AuthMode>(() => {
    if (this._session()) return 'internal';
    if (this.entra.isSignedIn()) return 'entra';
    return 'anonymous';
  });
  readonly isAuthenticated = computed(() => this.authMode() !== 'anonymous');
  /** Email from the internal access token (internal sessions only). */
  readonly userEmail = computed(() => this._session()?.email ?? null);
  /**
   * Stable id of the signed-in internal user; null when anonymous, for Microsoft accounts
   * and for an unusable `sub`. Only for keeping users' local data apart, never for
   * permissions (see readUserIdClaim).
   */
  readonly userId = computed(() => this._session()?.userId ?? null);
  /** Who is signed in, for display: internal email or Microsoft username. */
  readonly displayName = computed<string | null>(() => {
    switch (this.authMode()) {
      case 'internal':
        return this.userEmail();
      case 'entra':
        return this.entra.account()?.username ?? null;
      case 'anonymous':
        return null;
    }
  });
  readonly restoring = this._restoring.asReadonly();
  readonly sessionError = this._sessionError.asReadonly();
  /** How the last internal session ended; null before that, and while signed in. */
  readonly sessionEnd = this._sessionEnd.asReadonly();

  // --- commands ----------------------------------------------------------------

  /** POST /api/auth/register. Does not sign in: the backend issues no tokens on register. */
  register(email: string, password: string, registrationSecret: string): Promise<RegisterResponse> {
    return firstValueFrom(this.api.register({ email, password }, registrationSecret));
  }

  /**
   * POST /api/auth/login. The session exists only after the backend returns tokens.
   * Errors (401, 400, network) are re-thrown unchanged for the caller to display.
   */
  async login(email: string, password: string): Promise<void> {
    if (this.authMode() === 'entra') {
      throw new AuthModeConflictError('You are signed in with Microsoft. Sign out before using email and password.');
    }
    const tokens = await firstValueFrom(this.api.login({ email, password }));
    this.startSession(tokens);
  }

  /** Microsoft Entra sign-in (popup). Refused while an internal session is active. */
  async signInWithMicrosoft(): Promise<void> {
    if (this.authMode() === 'internal') {
      throw new AuthModeConflictError('You are signed in with email and password. Log out before using Microsoft.');
    }
    await this.entra.signIn();
  }

  /**
   * Ends the active session. Local state is cleared FIRST and unconditionally.
   *  - internal: the backend is asked to revoke the refresh token.
   *  - entra:    MSAL signs out of Microsoft. The internal /api/auth/logout is NOT called.
   * A failed server-side step is reported, not hidden.
   */
  async logout(): Promise<LogoutResult> {
    if (this.authMode() === 'entra') {
      return this.entra.signOut();
    }

    const refreshToken = this.storage.read();
    this.clearSession(null);

    if (!refreshToken) {
      return { kind: 'nothing-to-revoke' };
    }

    try {
      await firstValueFrom(this.api.logout({ refreshToken }));
      return { kind: 'revoked' };
    } catch (error: unknown) {
      return { kind: 'revoke-failed', message: describeApiError(error) };
    }
  }

  /**
   * Called once at startup (provideAppInitializer). The access token was lost on
   * reload, so exchange the stored refresh token for a new pair.
   */
  async restoreSession(): Promise<void> {
    if (!this.storage.read()) {
      return;
    }
    this._restoring.set(true);
    try {
      await this.refreshAccessToken();
    } catch {
      // Already recorded in sessionError (and session cleared on 401) by refreshAccessToken.
    } finally {
      this._restoring.set(false);
    }
  }

  /**
   * Exchanges the stored refresh token for a new access + refresh token.
   *
   * SINGLE FLIGHT: the backend rotates refresh tokens and treats reuse of an old
   * one as theft (it revokes the whole token family). If three requests hit 401
   * at once and each called /refresh with the same token, the 2nd and 3rd calls
   * would be "reuse" and log the user out. So every caller shares one promise.
   */
  refreshAccessToken(): Promise<string> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const refreshToken = this.storage.read();
    if (!refreshToken) {
      return Promise.reject(new SessionEndedError());
    }

    const generation = this.sessionGeneration;

    const refresh: Promise<string> = firstValueFrom(this.api.refresh({ refreshToken }))
      .then(
        (tokens) => {
          if (generation !== this.sessionGeneration) {
            // The user logged out while this refresh was in flight. Do not resurrect
            // the session; revoke the newly issued refresh token instead (best effort).
            this.api.logout({ refreshToken: tokens.refresh_token }).subscribe({ error: () => {} });
            throw new SessionEndedError();
          }
          this.startSession(tokens);
          return tokens.access_token;
        },
        (error: unknown) => {
          if (generation !== this.sessionGeneration) {
            // The user logged out meanwhile; logout may even be why this refresh got 401
            // (it revoked the same refresh token first). Do not report "session expired".
            throw new SessionEndedError();
          }
          if (error instanceof HttpErrorResponse && error.status === 401) {
            // Expired, revoked or reused refresh token: this session cannot continue.
            this.clearSession('Your session has expired. Please log in again.');
          } else {
            // Network/server problem: keep the refresh token so a later attempt can succeed.
            this._sessionError.set(describeApiError(error));
          }
          throw error;
        },
      )
      .finally(() => {
        // Clear the slot only if it still holds THIS refresh. After logout + a new
        // login, the slot may hold the new session's refresh; wiping it would let a
        // second, parallel refresh reuse the same rotating token.
        if (this.refreshInFlight === refresh) {
          this.refreshInFlight = null;
        }
      });

    this.refreshInFlight = refresh;
    return refresh;
  }

  // --- used by authInterceptor ---------------------------------------------------

  /**
   * Access token to attach to an outgoing API request, refreshed first if it is
   * about to expire. Null when there is no internal session (or refresh failed).
   */
  async getValidAccessToken(): Promise<string | null> {
    const session = this._session();
    if (!session) {
      return null;
    }
    if (Date.now() < session.expiresAt - EXPIRY_MARGIN_MS) {
      return session.accessToken;
    }
    try {
      return await this.refreshAccessToken();
    } catch {
      return null;
    }
  }

  /**
   * A request sent with `sentToken` got 401. Returns a token worth retrying with,
   * or null if the session could not be recovered.
   */
  async tokenAfterUnauthorized(sentToken: string): Promise<string | null> {
    const current = this._session()?.accessToken ?? null;
    if (current !== null && current !== sentToken) {
      // Another request already refreshed while this one was in flight.
      return current;
    }
    try {
      return await this.refreshAccessToken();
    } catch {
      return null;
    }
  }

  // --- internals -------------------------------------------------------------------

  private startSession(tokens: TokenResponse): void {
    // Replace the rotated refresh token before anything else can read the old one.
    this.storage.write(tokens.refresh_token);
    this._session.set({
      accessToken: tokens.access_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      email: readEmailClaim(tokens.access_token),
      userId: readUserIdClaim(tokens.access_token),
    });
    this._sessionError.set(null);
    this._sessionEnd.set(null);
  }

  private clearSession(reason: string | null): void {
    this.sessionGeneration++;
    // Detach any in-flight refresh: it belongs to the session that just ended (the
    // generation check discards its result). The next session starts its own refresh.
    this.refreshInFlight = null;
    this.storage.clear();
    this._session.set(null);
    this._sessionError.set(reason);
    // Only a rejected refresh gives a reason; logout() passes null.
    this._sessionEnd.set(reason === null ? 'signed-out' : 'expired');
  }
}
