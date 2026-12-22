/**
 * ==========================  TEST DOUBLE - NOT MICROSOFT  ==========================
 *
 * Stands in for MSAL Browser's PublicClientApplication in unit/integration tests.
 * It sits UNDERNEATH the real MsalService and MsalBroadcastService (MSAL Angular),
 * so the app code under test is unchanged.
 *
 * Why a double: jsdom cannot open popups, and there is no SPA app registration yet,
 * so real Microsoft sign-in cannot run in tests. Nothing here proves that real
 * Entra sign-in works; that is pending the Azure configuration.
 *
 * What it does:
 *  - returns results the test scripts (no network, never contacts Microsoft);
 *  - records every request the app makes to MSAL, so tests can assert what was
 *    (and was not) sent to Microsoft;
 *  - emits the same interaction events real MSAL emits for popups, so
 *    MsalBroadcastService.inProgress$ behaves realistically.
 *
 * Tokens it hands out are labelled strings ("test-double-access-token-N"), not JWTs.
 * Not imported by the app (main.ts), so it is never bundled.
 */
import {
  AccountInfo,
  AuthenticationResult,
  ClearCacheRequest,
  EndSessionPopupRequest,
  EventCallbackFunction,
  EventMessage,
  EventType,
  InteractionType,
  Logger,
  PopupRequest,
  SilentRequest,
} from '@azure/msal-browser';

export type MsalMethod =
  | 'initialize'
  | 'handleRedirectPromise'
  | 'loginPopup'
  | 'acquireTokenSilent'
  | 'acquireTokenPopup'
  | 'logoutPopup'
  | 'clearCache'
  | 'setActiveAccount';

/** One request the app made to MSAL. `request` is exactly what MSAL received. */
export interface MsalCall {
  method: MsalMethod;
  request: unknown;
}

/** A clearly fake account (reserved example.com domain, fake tenant GUID). */
export const TEST_DOUBLE_ACCOUNT: AccountInfo = {
  homeAccountId: 'test-double-home-account-id',
  environment: 'login.microsoftonline.com',
  tenantId: '11111111-1111-1111-1111-111111111111',
  username: 'test.double.user@example.com',
  localAccountId: 'test-double-local-account-id',
  name: 'Test Double User',
};

export class MsalTestDouble {
  readonly calls: MsalCall[] = [];

  /** Accounts "already in MSAL's cache" at startup. */
  cachedAccounts: AccountInfo[] = [];

  // Scripted behaviour. Defaults succeed; each test replaces what it needs.
  initializeImpl: () => Promise<void> = () => Promise.resolve();
  loginPopupImpl: (request: PopupRequest) => Promise<AuthenticationResult> = () =>
    Promise.resolve(this.result(this.nextToken(), TEST_DOUBLE_ACCOUNT));
  acquireTokenSilentImpl: (request: SilentRequest) => Promise<AuthenticationResult> = (request) =>
    Promise.resolve(this.result(this.nextToken(), request.account ?? TEST_DOUBLE_ACCOUNT));
  acquireTokenPopupImpl: (request: PopupRequest) => Promise<AuthenticationResult> = (request) =>
    Promise.resolve(this.result(this.nextToken(), request.account ?? TEST_DOUBLE_ACCOUNT));
  logoutPopupImpl: (request: EndSessionPopupRequest) => Promise<void> = () => Promise.resolve();

  private activeAccount: AccountInfo | null = null;
  private readonly callbacks: EventCallbackFunction[] = [];
  private tokenCounter = 0;
  private readonly logger = new Logger({}, 'msal-test-double', '0.0.0');

  /** "test-double-access-token-1", "-2", ... */
  nextToken(): string {
    this.tokenCounter += 1;
    return `test-double-access-token-${this.tokenCounter}`;
  }

  callsTo(method: MsalMethod): MsalCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  result(accessToken: string, account: AccountInfo): AuthenticationResult {
    return {
      authority: `https://login.microsoftonline.com/${TEST_DOUBLE_ACCOUNT.tenantId}`,
      uniqueId: account.localAccountId,
      tenantId: account.tenantId,
      scopes: [],
      account,
      idToken: 'test-double-id-token',
      idTokenClaims: {},
      accessToken,
      fromCache: false,
      expiresOn: new Date(Date.now() + 3_600_000),
      tokenType: 'Bearer',
      correlationId: 'test-double-correlation-id',
    };
  }

  // ---- the IPublicClientApplication surface that MSAL Angular and the app use ----

  initializeWrapperLibrary(): void {
    // Real MSAL records the wrapper SKU/version for telemetry. Nothing to do here.
  }

  initialize(): Promise<void> {
    this.calls.push({ method: 'initialize', request: undefined });
    return this.initializeImpl();
  }

  handleRedirectPromise(): Promise<AuthenticationResult | null> {
    this.calls.push({ method: 'handleRedirectPromise', request: undefined });
    return Promise.resolve(null); // popups only: there is never a redirect response
  }

  loginPopup(request: PopupRequest): Promise<AuthenticationResult> {
    this.calls.push({ method: 'loginPopup', request });
    return this.asPopup(() => this.loginPopupImpl(request));
  }

  acquireTokenSilent(request: SilentRequest): Promise<AuthenticationResult> {
    this.calls.push({ method: 'acquireTokenSilent', request });
    return this.acquireTokenSilentImpl(request);
  }

  acquireTokenPopup(request: PopupRequest): Promise<AuthenticationResult> {
    this.calls.push({ method: 'acquireTokenPopup', request });
    return this.asPopup(() => this.acquireTokenPopupImpl(request));
  }

  async logoutPopup(request: EndSessionPopupRequest): Promise<void> {
    this.calls.push({ method: 'logoutPopup', request });
    this.emit(EventType.LOGOUT_START);
    try {
      // Real MSAL clears the account from its cache before opening the popup.
      this.cachedAccounts = this.cachedAccounts.filter((a) => a.homeAccountId !== request.account?.homeAccountId);
      await this.logoutPopupImpl(request);
    } finally {
      this.emit(EventType.LOGOUT_END);
    }
  }

  clearCache(request?: ClearCacheRequest): Promise<void> {
    this.calls.push({ method: 'clearCache', request });
    this.cachedAccounts = this.cachedAccounts.filter((a) => a.homeAccountId !== request?.account?.homeAccountId);
    return Promise.resolve();
  }

  getAllAccounts(): AccountInfo[] {
    return [...this.cachedAccounts];
  }

  getActiveAccount(): AccountInfo | null {
    return this.activeAccount;
  }

  setActiveAccount(account: AccountInfo | null): void {
    this.calls.push({ method: 'setActiveAccount', request: account });
    this.activeAccount = account;
  }

  addEventCallback(callback: EventCallbackFunction): string {
    this.callbacks.push(callback);
    return `test-double-callback-${this.callbacks.length}`;
  }

  getLogger(): Logger {
    return this.logger;
  }

  // ---- helpers ----

  /** Real MSAL emits ACQUIRE_TOKEN_START/SUCCESS/FAILURE (Popup) around popup calls. */
  private async asPopup(run: () => Promise<AuthenticationResult>): Promise<AuthenticationResult> {
    this.emit(EventType.ACQUIRE_TOKEN_START);
    try {
      const result = await run();
      this.emit(EventType.ACQUIRE_TOKEN_SUCCESS);
      return result;
    } catch (error: unknown) {
      this.emit(EventType.ACQUIRE_TOKEN_FAILURE);
      throw error;
    }
  }

  private emit(eventType: EventType): void {
    const message: EventMessage = {
      eventType,
      interactionType: InteractionType.Popup,
      payload: null,
      error: null,
      correlationId: 'test-double-correlation-id',
      timestamp: Date.now(),
    };
    for (const callback of this.callbacks) callback(message);
  }
}
