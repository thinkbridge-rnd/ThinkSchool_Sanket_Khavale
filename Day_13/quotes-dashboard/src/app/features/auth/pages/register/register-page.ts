import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { AuthService } from '../../../../core/auth/auth.service';
import { registerErrorMessage } from '../../auth-error-messages';

/** Backend rule from AuthEndpointExtensions.cs: 8..128 characters. */
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

@Component({
  selector: 'app-register-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './register-page.html',
  styleUrl: './register-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegisterPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly passwordMin = PASSWORD_MIN;
  protected readonly passwordMax = PASSWORD_MAX;

  protected readonly form = this.fb.group(
    {
      email: ['', [Validators.required, Validators.email]],
      password: [
        '',
        [Validators.required, Validators.minLength(PASSWORD_MIN), Validators.maxLength(PASSWORD_MAX)],
      ],
      // Client-side only: never sent to the backend.
      confirmPassword: ['', [Validators.required]],
      // Sent once as the X-Registration-Secret header, then cleared. Never stored.
      registrationSecret: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );

  protected readonly showPassword = signal(false);
  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);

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

    const { email, password, registrationSecret } = this.form.getRawValue();
    try {
      const response = await this.auth.register(email, password, registrationSecret);
      // Registration issues no tokens: send the user to log in.
      await this.router.navigate(['/login'], {
        state: { registeredEmail: response.email, registeredMessage: response.message },
      });
    } catch (error: unknown) {
      this.errorMessage.set(registerErrorMessage(error));
    } finally {
      // Do not keep the secret around longer than the request.
      this.form.controls.registrationSecret.reset();
      this.submitting.set(false);
    }
  }
}

function passwordsMatch(group: AbstractControl): ValidationErrors | null {
  const password = group.get('password')?.value;
  const confirm = group.get('confirmPassword')?.value;
  return confirm && password !== confirm ? { passwordMismatch: true } : null;
}
