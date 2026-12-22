import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { AuthService, LogoutResult } from '../../auth/auth.service';

interface HeaderNotice {
  tone: 'success' | 'warning';
  message: string;
}

/**
 * App-wide header: brand, navigation and the auth area.
 *  - Anonymous: Log in / Register links.
 *  - Signed in: who is signed in, and Log out (AuthService decides how).
 *
 * All auth state comes from AuthService; the header keeps only the result
 * of a logout started here, to say whether the server revoked the session.
 */
@Component({
  selector: 'app-header',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './app-header.html',
  styleUrl: './app-header.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppHeader {
  private readonly auth = inject(AuthService);

  protected readonly authMode = this.auth.authMode;
  protected readonly displayName = this.auth.displayName;
  /** True while a logout started from the header is running (prevents a double click). */
  protected readonly loggingOut = signal(false);

  /**
   * Result of the last logout started here. linkedSignal resets it whenever the
   * signed-in state changes, so an old "logged out" message never reappears
   * after the user signs in again (or signs out from another page).
   */
  private readonly logoutResult = linkedSignal<boolean, LogoutResult | null>({
    source: this.auth.isAuthenticated,
    computation: () => null,
  });

  protected readonly logoutNotice = computed<HeaderNotice | null>(() => {
    const result = this.logoutResult();
    return result === null ? null : describeLogout(result);
  });

  protected async logout(): Promise<void> {
    if (this.loggingOut()) {
      return;
    }
    this.loggingOut.set(true);
    try {
      // AuthService clears the session first, then (for internal sessions) asks the server to revoke it.
      const result = await this.auth.logout();
      this.logoutResult.set(result);
    } finally {
      this.loggingOut.set(false);
    }
  }

  protected dismissNotice(): void {
    this.logoutResult.set(null);
  }
}

function describeLogout(result: LogoutResult): HeaderNotice {
  switch (result.kind) {
    case 'revoked':
    case 'nothing-to-revoke':
      return { tone: 'success', message: 'You have been logged out.' };
    case 'revoke-failed':
      return {
        tone: 'warning',
        message: `You are logged out on this device, but the server could not revoke your session: ${result.message}`,
      };
    case 'microsoft-signed-out':
      return { tone: 'success', message: 'You have been signed out of Microsoft.' };
    case 'microsoft-sign-out-incomplete':
      return {
        tone: 'warning',
        message: `You are signed out of this app, but Microsoft sign-out did not finish: ${result.message}`,
      };
  }
}
