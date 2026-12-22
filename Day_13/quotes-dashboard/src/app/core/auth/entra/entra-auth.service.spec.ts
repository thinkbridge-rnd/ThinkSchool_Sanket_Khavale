/**
 * EntraAuthService with the REAL MsalService / MsalBroadcastService (MSAL Angular)
 * on top of an MSAL TEST DOUBLE (src/testing/msal-test-double.ts).
 *
 * These tests verify OUR code: what we ask MSAL for, how we react to MSAL's real
 * error types, and our state. They do NOT prove real Microsoft sign-in works;
 * that needs the Azure configuration and is pending.
 */
import { TestBed } from '@angular/core/testing';
import { MSAL_INSTANCE, MsalService } from '@azure/msal-angular';
import {
  AuthError,
  BrowserAuthError,
  BrowserAuthErrorCodes,
  BrowserCacheLocation,
  IPublicClientApplication,
  InteractionRequiredAuthError,
  PopupRequest,
  SilentRequest,
} from '@azure/msal-browser';

import { MsalTestDouble, TEST_DOUBLE_ACCOUNT } from '../../../../testing/msal-test-double';
import { EntraConfig } from './entra.config';
import { EntraAuthService } from './entra-auth.service';
import { EntraAuthError } from './entra-errors';
import { provideEntraAuth } from './entra.providers';

/** Obviously fake, well-formed values (not configuration). */
const TEST_CONFIG: EntraConfig = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  spaClientId: '22222222-2222-2222-2222-222222222222',
  apiScopes: ['api://33333333-3333-3333-3333-333333333333/access_as_user'],
  redirectUri: 'http://localhost:4200/auth/redirect',
};

const browserError = (code: string) => new BrowserAuthError(code, 'test-correlation-id');
const interactionRequired = () => new InteractionRequiredAuthError('interaction_required', 'test-correlation-id');

/** A promise the test resolves/rejects by hand, to observe state "while the popup is open". */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('EntraAuthService (MSAL test double; not real Microsoft)', () => {
  let msal: MsalTestDouble;
  let entra: EntraAuthService;

  beforeEach(() => {
    sessionStorage.clear();
    msal = new MsalTestDouble();
    TestBed.configureTestingModule({
      providers: [provideEntraAuth(TEST_CONFIG), { provide: MSAL_INSTANCE, useValue: msal }],
    });
    entra = TestBed.inject(EntraAuthService);
  });

  describe('startup', () => {
    it('initialize(): MSAL ready, nobody signed in, no popup opened', async () => {
      expect(entra.status()).toBe('initializing');
      await entra.initialize();

      expect(entra.status()).toBe('ready');
      expect(entra.isSignedIn()).toBe(false);
      expect(entra.busy()).toBe(false);
      expect(msal.callsTo('loginPopup')).toHaveLength(0);
    });

    it('restores the single account in MSAL cache (page reload)', async () => {
      msal.cachedAccounts = [TEST_DOUBLE_ACCOUNT];
      await entra.initialize();

      expect(entra.isSignedIn()).toBe(true);
      expect(entra.account()).toEqual({ username: TEST_DOUBLE_ACCOUNT.username, name: TEST_DOUBLE_ACCOUNT.name });
      expect(msal.getActiveAccount()).toBe(TEST_DOUBLE_ACCOUNT);
    });

    it('does not guess when several accounts are cached', async () => {
      msal.cachedAccounts = [TEST_DOUBLE_ACCOUNT, { ...TEST_DOUBLE_ACCOUNT, homeAccountId: 'second', username: 'second@example.com' }];
      await entra.initialize();
      expect(entra.isSignedIn()).toBe(false);
    });

    it('MSAL failing to start -> status "unavailable" with a safe message', async () => {
      msal.initializeImpl = () => Promise.reject(new AuthError('invalid_config', 'details that should not be shown'));
      await entra.initialize();

      expect(entra.status()).toBe('unavailable');
      expect(entra.error()).toBe('Microsoft sign-in failed (invalid_config).');
    });
  });

  describe('sign-in (popup)', () => {
    beforeEach(async () => {
      await entra.initialize();
    });

    it('success: account set only after Microsoft returns it; requests exactly the API scope', async () => {
      const popup = deferred<void>();
      msal.loginPopupImpl = async () => {
        await popup.promise;
        return msal.result(msal.nextToken(), TEST_DOUBLE_ACCOUNT);
      };

      const signIn = entra.signIn();
      await Promise.resolve();
      expect(entra.busy()).toBe(true); // popup open: the UI disables the button
      expect(entra.isSignedIn()).toBe(false);

      popup.resolve();
      await signIn;

      expect(entra.isSignedIn()).toBe(true);
      expect(entra.busy()).toBe(false);
      expect(msal.getActiveAccount()).toBe(TEST_DOUBLE_ACCOUNT);
      expect((msal.callsTo('loginPopup')[0].request as PopupRequest).scopes).toEqual(TEST_CONFIG.apiScopes);
    });

    it.each([
      [BrowserAuthErrorCodes.userCancelled, 'cancelled', 'Microsoft sign-in was cancelled.'],
      [BrowserAuthErrorCodes.popupWindowError, 'popup-blocked', 'The Microsoft sign-in window could not open. Allow pop-ups for this site and try again.'],
      [BrowserAuthErrorCodes.emptyWindowError, 'popup-blocked', 'The Microsoft sign-in window could not open. Allow pop-ups for this site and try again.'],
      [BrowserAuthErrorCodes.interactionInProgress, 'in-progress', 'A Microsoft sign-in window is already open.'],
      [BrowserAuthErrorCodes.timedOut, 'timed-out', 'The Microsoft sign-in window did not respond. Check that the redirect URI points to /auth/redirect.'],
    ])('MSAL error %s -> EntraAuthError "%s", not signed in', async (msalCode, appCode, message) => {
      msal.loginPopupImpl = () => Promise.reject(browserError(msalCode));

      const error = await entra.signIn().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(EntraAuthError);
      expect((error as EntraAuthError).code).toBe(appCode);
      expect((error as EntraAuthError).message).toBe(message);
      expect(entra.isSignedIn()).toBe(false);
      expect(entra.busy()).toBe(false);
    });

    it('error messages never echo MSAL error details (which can include server text)', async () => {
      msal.loginPopupImpl = () =>
        Promise.reject(new AuthError('invalid_client', 'AADSTS7000218: something with test-double-access-token-99'));

      const error = (await entra.signIn().catch((e: unknown) => e)) as EntraAuthError;

      expect(error.message).toBe('Microsoft sign-in failed (invalid_client).');
      expect(error.message).not.toContain('test-double-access-token');
    });
  });

  describe('token acquisition', () => {
    beforeEach(async () => {
      await entra.initialize();
      await entra.signIn();
      msal.calls.length = 0;
    });

    it('acquireTokenSilent with the API scope and the signed-in account; no popup', async () => {
      const token = await entra.getAccessToken();

      expect(token).toMatch(/^test-double-access-token-\d+$/);
      const request = msal.callsTo('acquireTokenSilent')[0].request as SilentRequest;
      expect(request.scopes).toEqual(TEST_CONFIG.apiScopes);
      expect(request.account).toBe(TEST_DOUBLE_ACCOUNT);
      expect(request.forceRefresh).toBe(false);
      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(0);
    });

    it('forceRefresh is passed through (used by the interceptor after a 401)', async () => {
      await entra.getAccessToken({ forceRefresh: true });
      expect((msal.callsTo('acquireTokenSilent')[0].request as SilentRequest).forceRefresh).toBe(true);
    });

    it('interaction required, background call: returns null, flags it, opens NO popup', async () => {
      msal.acquireTokenSilentImpl = () => Promise.reject(interactionRequired());

      expect(await entra.getAccessToken()).toBeNull();
      expect(entra.interactionRequired()).toBe(true);
      expect(entra.isSignedIn()).toBe(true); // still signed in; just needs the user
      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(0);
    });

    it('interaction required + allowPopup (user click): popup fallback returns a token', async () => {
      msal.acquireTokenSilentImpl = () => Promise.reject(interactionRequired());
      await entra.getAccessToken(); // background request flags it
      expect(entra.interactionRequired()).toBe(true);

      await entra.reconnect(); // "Continue with Microsoft"

      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(1);
      expect((msal.callsTo('acquireTokenPopup')[0].request as PopupRequest).scopes).toEqual(TEST_CONFIG.apiScopes);
      expect(entra.interactionRequired()).toBe(false);
    });

    it('popup fallback is single-flight: 3 concurrent callers -> 1 popup, same token', async () => {
      msal.acquireTokenSilentImpl = () => Promise.reject(interactionRequired());
      const popup = deferred<void>();
      msal.acquireTokenPopupImpl = async (request) => {
        await popup.promise;
        return msal.result('test-double-access-token-from-popup', request.account ?? TEST_DOUBLE_ACCOUNT);
      };

      const callers = [1, 2, 3].map(() => entra.getAccessToken({ allowPopup: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      popup.resolve();
      const tokens = await Promise.all(callers);

      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(1);
      expect(tokens).toEqual(Array(3).fill('test-double-access-token-from-popup'));
    });

    it('a non-interaction MSAL failure returns null and keeps the session', async () => {
      msal.acquireTokenSilentImpl = () => Promise.reject(new AuthError('endpoints_resolution_error', 'offline'));

      expect(await entra.getAccessToken()).toBeNull();
      expect(entra.interactionRequired()).toBe(false);
      expect(entra.isSignedIn()).toBe(true);
      expect(entra.error()).toBe('Microsoft sign-in failed (endpoints_resolution_error).');
    });
  });

  describe('sign-out', () => {
    beforeEach(async () => {
      await entra.initialize();
      await entra.signIn();
    });

    it('clears local state BEFORE the logout popup finishes, then reports success', async () => {
      const popup = deferred<void>();
      msal.logoutPopupImpl = () => popup.promise;

      const signOut = entra.signOut();
      expect(entra.isSignedIn()).toBe(false); // immediately, not after Microsoft answers

      popup.resolve();
      expect(await signOut).toEqual({ kind: 'microsoft-signed-out' });

      const request = msal.callsTo('logoutPopup')[0].request as { account: unknown; postLogoutRedirectUri: string };
      expect(request.account).toBe(TEST_DOUBLE_ACCOUNT);
      expect(request.postLogoutRedirectUri).toBe(TEST_CONFIG.redirectUri); // the bridge page
      expect(msal.getActiveAccount()).toBeNull();
      expect(await entra.getAccessToken()).toBeNull(); // no token after sign-out
    });

    it('logout popup blocked: still signed out locally, MSAL cache cleared, failure reported', async () => {
      msal.logoutPopupImpl = () => Promise.reject(browserError(BrowserAuthErrorCodes.popupWindowError));

      const result = await entra.signOut();

      expect(result).toEqual({
        kind: 'microsoft-sign-out-incomplete',
        message: 'The Microsoft sign-in window could not open. Allow pop-ups for this site and try again.',
      });
      expect(entra.isSignedIn()).toBe(false);
      expect(msal.callsTo('clearCache')).toHaveLength(1);
      expect(msal.getAllAccounts()).toEqual([]);
      expect(msal.getActiveAccount()).toBeNull();
    });
  });
});

describe('provideEntraAuth wiring', () => {
  it('placeholders (the committed config): MSAL is NOT registered, status "not-configured"', async () => {
    TestBed.configureTestingModule({ providers: [provideEntraAuth()] });
    const entra = TestBed.inject(EntraAuthService);

    expect(TestBed.inject(MSAL_INSTANCE, null, { optional: true })).toBeNull();
    expect(TestBed.inject(MsalService, null, { optional: true })).toBeNull();

    await entra.initialize();
    expect(entra.status()).toBe('not-configured');
    expect(entra.isConfigured()).toBe(false);
    expect(entra.configProblems.length).toBe(4);
    expect(await entra.getAccessToken()).toBeNull();
    const error = (await entra.signIn().catch((e: unknown) => e)) as EntraAuthError;
    expect(error.code).toBe('not-configured');
  });

  it('valid config: a real PublicClientApplication is created with our settings (not started)', () => {
    TestBed.configureTestingModule({ providers: [provideEntraAuth(TEST_CONFIG)] });

    const instance = TestBed.inject(MSAL_INSTANCE) as IPublicClientApplication;
    const { auth, cache, system } = instance.getConfiguration();

    expect(auth.clientId).toBe(TEST_CONFIG.spaClientId);
    expect(auth.authority).toBe(`https://login.microsoftonline.com/${TEST_CONFIG.tenantId}`);
    expect(auth.redirectUri).toBe(TEST_CONFIG.redirectUri);
    expect(auth.postLogoutRedirectUri).toBe(TEST_CONFIG.redirectUri);
    expect(cache.cacheLocation).toBe(BrowserCacheLocation.SessionStorage);
    expect(system.loggerOptions.piiLoggingEnabled).toBe(false);
    expect(TestBed.inject(MsalService)).toBeTruthy();
  });
});
