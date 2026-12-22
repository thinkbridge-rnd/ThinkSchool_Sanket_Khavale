import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { AuthService, LogoutResult } from '../../../../core/auth/auth.service';
import { EntraAuthService } from '../../../../core/auth/entra/entra-auth.service';
import { loginErrorMessage, microsoftErrorMessage } from '../../auth-error-messages';

/** What the page shows; drives the template's @switch. */
type LoginView = 'restoring' | 'signed-in' | 'form';

/** State of the Microsoft sign-in option; drives a second @switch. */
type MicrosoftView = 'not-configured' | 'unavailable' | 'ready';

/** Router state passed by RegisterPage after a successful registration. */
interface RegisteredState {
  registeredEmail: string;
  registeredMessage: string;
}

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly entra = inject(EntraAuthService);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  protected readonly showPassword = signal(false);
  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly logoutResult = signal<LogoutResult | null>(null);
  protected readonly microsoftError = signal<string | null>(null);

  protected readonly authMode = this.auth.authMode;
  protected readonly displayName = this.auth.displayName;
  protected readonly sessionError = this.auth.sessionError;

  protected readonly microsoftBusy = this.entra.busy;
  protected readonly microsoftInteractionRequired = this.entra.interactionRequired;
  /** Setting names (never values) still missing from entra.config.ts. */
  protected readonly microsoftConfigProblems = this.entra.configProblems;
  protected readonly microsoftStartupError = this.entra.error;

  protected readonly microsoftView = computed<MicrosoftView>(() => {
    switch (this.entra.status()) {
      case 'not-configured':
        return 'not-configured';
      case 'unavailable':
        return 'unavailable';
      default:
        return 'ready';
    }
  });

  protected readonly view = computed<LoginView>(() => {
    if (this.auth.restoring()) return 'restoring';
    if (this.auth.isAuthenticated()) return 'signed-in';
    return 'form';
  });

  constructor() {
    const state: unknown = history.state;
    if (isRegisteredState(state)) {
      this.form.controls.email.setValue(state.registeredEmail);
      this.notice.set(`${state.registeredMessage} Please log in.`);
    }
  }

  protected togglePassword(): void {
    this.showPassword.update((shown) => !shown);
  }

  protected async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.errorMessage.set(null);
    this.logoutResult.set(null);

    const { email, password } = this.form.getRawValue();
    try {
      await this.auth.login(email, password);
      this.form.controls.password.reset();
      this.notice.set(null);
    } catch (error: unknown) {
      this.errorMessage.set(loginErrorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }

  protected async signInWithMicrosoft(): Promise<void> {
    this.microsoftError.set(null);
    this.errorMessage.set(null);
    this.logoutResult.set(null);
    try {
      // Authenticated only if Microsoft returns an account; see EntraAuthService.signIn().
      await this.auth.signInWithMicrosoft();
      this.notice.set(null);
    } catch (error: unknown) {
      this.microsoftError.set(microsoftErrorMessage(error));
    }
  }

  /** Microsoft needs the user again (consent/MFA/expired session): silent, then popup. */
  protected async continueWithMicrosoft(): Promise<void> {
    this.microsoftError.set(null);
    try {
      await this.entra.reconnect();
    } catch (error: unknown) {
      this.microsoftError.set(microsoftErrorMessage(error));
    }
  }

  protected async logout(): Promise<void> {
    this.microsoftError.set(null);
    this.logoutResult.set(await this.auth.logout());
  }
}

function isRegisteredState(value: unknown): value is RegisteredState {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Partial<Record<keyof RegisteredState, unknown>>;
  return (
    typeof candidate.registeredEmail === 'string' &&
    typeof candidate.registeredMessage === 'string'
  );
}
