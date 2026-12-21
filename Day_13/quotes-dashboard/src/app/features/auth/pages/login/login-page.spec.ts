/**
 * LoginPage - the Microsoft sign-in part of the UI.
 *
 * "Configured" tests use the MSAL TEST DOUBLE (src/testing/msal-test-double.ts)
 * under the real MSAL Angular services: they check what the page shows and what
 * it asks MSAL to do. Real Microsoft sign-in is NOT exercised (pending Azure config).
 *
 * No HTTP is expected from the Microsoft flow; a recording interceptor fails the
 * test if any request is made (and never lets one leave the machine).
 */
import { HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MSAL_INSTANCE } from '@azure/msal-angular';
import { BrowserAuthError, BrowserAuthErrorCodes, InteractionRequiredAuthError } from '@azure/msal-browser';
import { EMPTY } from 'rxjs';

import { MsalTestDouble, TEST_DOUBLE_ACCOUNT } from '../../../../../testing/msal-test-double';
import { EntraConfig } from '../../../../core/auth/entra/entra.config';
import { EntraAuthService } from '../../../../core/auth/entra/entra-auth.service';
import { provideEntraAuth } from '../../../../core/auth/entra/entra.providers';
import { LoginPage } from './login-page';

/** Obviously fake, well-formed values (not configuration). */
const TEST_CONFIG: EntraConfig = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  spaClientId: '22222222-2222-2222-2222-222222222222',
  apiScopes: ['api://33333333-3333-3333-3333-333333333333/access_as_user'],
  redirectUri: 'http://localhost:4200/auth/redirect',
};

let httpRequests: string[] = [];
const recordAndBlock: HttpInterceptorFn = (req) => {
  httpRequests.push(`${req.method} ${req.url}`);
  return EMPTY;
};

function button(fixture: ComponentFixture<LoginPage>, label: string): HTMLButtonElement | undefined {
  const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
  return buttons.find((b) => b.textContent?.trim() === label);
}

const text = (fixture: ComponentFixture<LoginPage>) => (fixture.nativeElement as HTMLElement).textContent ?? '';

async function click(fixture: ComponentFixture<LoginPage>, label: string): Promise<void> {
  const target = button(fixture, label);
  if (!target) throw new Error(`No button "${label}"`);
  target.click();
  // Let the click handler's promises (MSAL double) settle, then render.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
}

describe('LoginPage - Microsoft sign-in', () => {
  beforeEach(() => {
    httpRequests = [];
    sessionStorage.clear();
  });

  afterEach(() => {
    expect(httpRequests).toEqual([]);
  });

  it('not configured (committed placeholders): disabled button + names of the missing settings', async () => {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [provideRouter([]), provideHttpClient(withInterceptors([recordAndBlock])), provideEntraAuth()],
    });
    await TestBed.inject(EntraAuthService).initialize();
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();

    expect(button(fixture, 'Sign in with Microsoft')?.disabled).toBe(true);
    const items = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.microsoft-problems li'));
    expect(items.map((li) => li.textContent?.split(':')[0])).toEqual(['tenantId', 'spaClientId', 'apiScopes', 'redirectUri']);
    expect(button(fixture, 'Log in')).toBeTruthy(); // email/password still available
  });

  describe('configured (MSAL test double)', () => {
    let msal: MsalTestDouble;
    let fixture: ComponentFixture<LoginPage>;

    beforeEach(async () => {
      msal = new MsalTestDouble();
      TestBed.configureTestingModule({
        imports: [LoginPage],
        providers: [
          provideRouter([]),
          provideHttpClient(withInterceptors([recordAndBlock])),
          provideEntraAuth(TEST_CONFIG),
          { provide: MSAL_INSTANCE, useValue: msal },
        ],
      });
      await TestBed.inject(EntraAuthService).initialize();
      fixture = TestBed.createComponent(LoginPage);
      await fixture.whenStable();
    });

    it('sign in -> "Signed in with Microsoft"; sign out -> back to the form', async () => {
      expect(button(fixture, 'Sign in with Microsoft')?.disabled).toBe(false);

      await click(fixture, 'Sign in with Microsoft');

      expect(msal.callsTo('loginPopup')).toHaveLength(1);
      expect(text(fixture)).toContain(`Signed in with Microsoft as ${TEST_DOUBLE_ACCOUNT.username}`);
      expect(button(fixture, 'Log in')).toBeUndefined(); // the email/password form is hidden

      await click(fixture, 'Sign out of Microsoft');

      expect(msal.callsTo('logoutPopup')).toHaveLength(1);
      expect(text(fixture)).toContain('You have been signed out of Microsoft.');
      expect(button(fixture, 'Log in')).toBeTruthy();
    });

    it('cancelled popup: message shown, still on the form, not signed in', async () => {
      msal.loginPopupImpl = () => Promise.reject(new BrowserAuthError(BrowserAuthErrorCodes.userCancelled, 'test'));

      await click(fixture, 'Sign in with Microsoft');

      expect(text(fixture)).toContain('Microsoft sign-in was cancelled.');
      expect(button(fixture, 'Log in')).toBeTruthy();
      expect(text(fixture)).not.toContain('Signed in with Microsoft');
    });

    it('interaction required: "Continue with Microsoft" opens a popup (user click), then disappears', async () => {
      await click(fixture, 'Sign in with Microsoft');
      msal.acquireTokenSilentImpl = () =>
        Promise.reject(new InteractionRequiredAuthError('interaction_required', 'test-correlation-id'));
      await TestBed.inject(EntraAuthService).getAccessToken(); // a background API call would do this
      await fixture.whenStable();

      expect(button(fixture, 'Continue with Microsoft')).toBeTruthy();
      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(0); // no popup without a click

      await click(fixture, 'Continue with Microsoft');

      expect(msal.callsTo('acquireTokenPopup')).toHaveLength(1);
      expect(button(fixture, 'Continue with Microsoft')).toBeUndefined();
    });
  });
});
