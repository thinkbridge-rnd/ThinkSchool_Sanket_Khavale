import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { MsalService } from '@azure/msal-angular';
import type { AccountInfo, InteractionStatus, PopupRequest, SilentRequest } from '@azure/msal-browser';
import { firstValueFrom, of } from 'rxjs';

import { ENTRA_CONFIG, entraConfigProblems } from './entra.config';
import { EntraAuthError } from './entra-errors';
import { ENTRA_MSAL } from './entra-msal';

/**
 *  not-configured - placeholders in entra.config.ts; MSAL is not created at all
 *  initializing   - MSAL is starting / restoring a cached account
 *  ready          - MSAL usable
 *  unavailable    - MSAL failed to start (see error())
 */
export type EntraStatus = 'not-configured' | 'initializing' | 'ready' | 'unavailable';

/** What the UI may show about the Microsoft account. */
export interface EntraAccountSummary {
  username: string;
  name: string | null;
}

/** Result of signOut(). The local Microsoft session is cleared in every case. */
export type EntraSignOutResult =
  | { kind: 'microsoft-signed-out' }
  | { kind: 'microsoft-sign-out-incomplete'; message: string };

export interface EntraTokenOptions {
  /** Ignore MSAL's cached access token and get a new one (used after a 401). */
  forceRefresh?: boolean;
  /**
   * Allow a popup if silent acquisition needs user interaction. Only pass true
   * from a user gesture (click): browsers block popups from background requests.
   */
  allowPopup?: boolean;
}

/**
 * Microsoft Entra ID sign-in and token acquisition through MSAL Angular / MSAL Browser.
 *
 * Separation from internal (email/password) auth:
 *  - It never reads RefreshTokenStorage or calls /api/auth/*.
 *  - MSAL keeps its own cache (sessionStorage, MSAL-managed keys). This service
 *    never sees MSAL's refresh token; it only receives access tokens for the API scope.
 *  - MSAL talks to login.microsoftonline.com with its own fetch, not Angular's
 *    HttpClient, so the app's interceptor never touches Microsoft requests.
 */
@Injectable({ providedIn: 'root' })
export class EntraAuthService {
  private readonly config = inject(ENTRA_CONFIG);
  /** Null when Entra is not configured (MSAL is then not even downloaded). */
  private readonly entraMsal = inject(ENTRA_MSAL, { optional: true });
  private readonly msal = this.entraMsal?.service ?? null;

  // --- state ------------------------------------------------------------------
  private readonly _status = signal<EntraStatus>(this.msal ? 'initializing' : 'not-configured');
  private readonly _account = signal<AccountInfo | null>(null);
  private readonly _interactionRequired = signal(false);
  private readonly _error = signal<string | null>(null);

  /** MSAL's own interaction status (login/acquireToken/logout popups), as a signal. */
  private readonly msalInteraction = toSignal<InteractionStatus, InteractionStatus>(
    this.entraMsal?.broadcast.inProgress$ ?? of('none'),
    { initialValue: 'startup' },
  );

  /** The one interactive token popup in flight (single flight, like the internal refresh). */
  private popupInFlight: Promise<string> | null = null;

  // --- public read-only state ---------------------------------------------------
  readonly status = this._status.asReadonly();
  readonly isConfigured = computed(() => this._status() !== 'not-configured');
  /** Setting names still missing (never values), for the UI and docs. */
  readonly configProblems = entraConfigProblems(this.config);
  readonly isSignedIn = computed(() => this._account() !== null);
  readonly account = computed<EntraAccountSummary | null>(() => {
    const account = this._account();
    return account ? { username: account.username, name: account.name ?? null } : null;
  });
  /** Silent token acquisition needs the user (e.g. consent or MFA); offer "Continue with Microsoft". */
  readonly interactionRequired = this._interactionRequired.asReadonly();
  readonly error = this._error.asReadonly();
  /** True while MSAL starts up or a Microsoft popup is open; the UI disables the button. */
  readonly busy = computed(
    () =>
      this._status() === 'initializing' ||
      (this._status() === 'ready' && this.msalInteraction() !== 'none'),
  );

  // --- lifecycle ------------------------------------------------------------------

  /**
   * Called once at startup (provideAppInitializer). Starts MSAL and restores a
   * Microsoft account from MSAL's cache, if exactly one is present.
   */
  async initialize(): Promise<void> {
    if (!this.msal) {
      return;
    }
    try {
      await firstValueFrom(this.msal.initialize());
      // We only use popups, so this normally returns null; it also moves MSAL's
      // interaction status from "startup" to "none".
      await firstValueFrom(this.msal.handleRedirectObservable());
      this._account.set(this.restoreAccount());
      this._status.set('ready');
    } catch (error: unknown) {
      this._status.set('unavailable');
      this._error.set(this.toEntraAuthError(error).message);
    }
  }

  // --- commands -------------------------------------------------------------------

  /**
   * Opens the Microsoft sign-in popup (call from a click). Signed in only after
   * Microsoft returns an account; cancellation and errors are re-thrown as EntraAuthError.
   */
  async signIn(): Promise<void> {
    const msal = this.requireMsal();
    this._error.set(null);

    const request: PopupRequest = { scopes: [...this.config.apiScopes] };
    try {
      const result = await firstValueFrom(msal.loginPopup(request));
      msal.instance.setActiveAccount(result.account);
      this._account.set(result.account);
      this._interactionRequired.set(false);
    } catch (error: unknown) {
      const entraError = this.toEntraAuthError(error);
      this._error.set(entraError.message);
      throw entraError;
    }
  }

  /**
   * Access token for the QuotesApi scope, or null if there is no Microsoft session
   * or it cannot be obtained silently (then interactionRequired() becomes true).
   *
   * acquireTokenSilent first (MSAL's cache, then MSAL's own refresh token with
   * Microsoft). Popup fallback only when `allowPopup` is true.
   */
  async getAccessToken(options: EntraTokenOptions = {}): Promise<string | null> {
    const account = this._account();
    if (!this.msal || !account) {
      return null;
    }

    const request: SilentRequest = {
      scopes: [...this.config.apiScopes],
      account,
      forceRefresh: options.forceRefresh ?? false,
    };

    try {
      const result = await firstValueFrom(this.msal.acquireTokenSilent(request));
      this._interactionRequired.set(false);
      return result.accessToken;
    } catch (error: unknown) {
      if (this.entraMsal?.isInteractionRequired(error)) {
        if (options.allowPopup) {
          return this.acquireTokenWithPopup(account);
        }
        this._interactionRequired.set(true);
        return null;
      }
      this._error.set(this.toEntraAuthError(error).message);
      return null;
    }
  }

  /** User clicked "Continue with Microsoft" after interactionRequired(): silent, then popup. */
  async reconnect(): Promise<void> {
    this.requireMsal();
    const token = await this.getAccessToken({ allowPopup: true });
    if (token === null) {
      throw new EntraAuthError('failed', this._error() ?? 'Could not get a Microsoft access token.');
    }
  }

  /**
   * Signs out of Microsoft for this app. The local session is cleared FIRST and
   * unconditionally; then MSAL's logout popup ends the Microsoft session. A failed
   * or cancelled popup is reported, not hidden.
   */
  async signOut(): Promise<EntraSignOutResult> {
    const account = this._account();
    this._account.set(null);
    this._interactionRequired.set(false);
    this._error.set(null);

    if (!this.msal || !account) {
      return { kind: 'microsoft-signed-out' };
    }

    try {
      // MSAL clears its own cache for this account before opening the popup.
      await firstValueFrom(
        this.msal.logoutPopup({ account, postLogoutRedirectUri: this.config.redirectUri }),
      );
      return { kind: 'microsoft-signed-out' };
    } catch (error: unknown) {
      // Make sure MSAL forgets the account locally even if the popup never opened.
      await this.msal.instance.clearCache({ account }).catch(() => undefined);
      return { kind: 'microsoft-sign-out-incomplete', message: this.toEntraAuthError(error).message };
    } finally {
      this.msal.instance.setActiveAccount(null);
    }
  }

  // --- internals --------------------------------------------------------------------

  private acquireTokenWithPopup(account: AccountInfo): Promise<string> {
    if (this.popupInFlight) {
      return this.popupInFlight;
    }
    const msal = this.requireMsal();
    const request: PopupRequest = { scopes: [...this.config.apiScopes], account };

    const popup: Promise<string> = firstValueFrom(msal.acquireTokenPopup(request))
      .then(
        (result) => {
          msal.instance.setActiveAccount(result.account);
          this._account.set(result.account);
          this._interactionRequired.set(false);
          return result.accessToken;
        },
        (error: unknown) => {
          const entraError = this.toEntraAuthError(error);
          this._error.set(entraError.message);
          throw entraError;
        },
      )
      .finally(() => {
        if (this.popupInFlight === popup) {
          this.popupInFlight = null;
        }
      });

    this.popupInFlight = popup;
    return popup;
  }

  /** Active account, or the only cached account. Several cached accounts: ask the user. */
  private restoreAccount(): AccountInfo | null {
    const instance = this.requireMsal().instance;
    const active = instance.getActiveAccount();
    if (active) {
      return active;
    }
    const accounts = instance.getAllAccounts();
    if (accounts.length === 1) {
      instance.setActiveAccount(accounts[0]);
      return accounts[0];
    }
    return null;
  }

  /** Only reached after an MSAL call failed, so MSAL is present; the fallback is for the types. */
  private toEntraAuthError(error: unknown): EntraAuthError {
    return (
      this.entraMsal?.toEntraAuthError(error) ?? new EntraAuthError('failed', 'Microsoft sign-in failed.')
    );
  }

  private requireMsal(): MsalService {
    if (!this.msal) {
      throw new EntraAuthError('not-configured', 'Microsoft sign-in is not configured for this environment.');
    }
    return this.msal;
  }
}
