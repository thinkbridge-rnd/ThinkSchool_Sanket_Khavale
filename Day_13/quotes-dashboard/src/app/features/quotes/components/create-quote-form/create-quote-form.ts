import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { finalize } from 'rxjs';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { mapCreateQuoteError } from '../../create-quote-errors';
import {
  AUTHOR_MAX_LENGTH,
  CreateQuoteFieldLabel,
  TEXT_MAX_LENGTH,
  authorValidators,
  createQuoteErrorMessage,
  textValidators,
} from '../../create-quote-validators';
import { QuotesApiService } from '../../services/quotes-api.service';

type FieldName = 'author' | 'text';

/** Messages use the visible label text, so they match what the user sees. */
const FIELD_LABELS: Record<FieldName, CreateQuoteFieldLabel> = { author: 'Author', text: 'Quote text' };

/**
 * The Create Quote form: POST /api/quotes with a Reactive Form.
 * Shown inside CreateQuoteDialog, which owns the popup, focus return and the toast.
 *
 * - Validators mirror the backend rules (see create-quote-validators.ts).
 * - Errors show after a field is touched or after a submit attempt.
 * - An invalid submit focuses the first invalid field.
 * - While the POST runs: the form is dimmed under an overlay with a circular
 *   spinner, the button is disabled and further submits are ignored.
 * - 400 field errors appear under their field; other failures in the general alert.
 *   Entered values are kept on failure.
 * - Success: form reset and `created` emitted (the dialog closes and shows a toast).
 */
@Component({
  selector: 'app-create-quote-form',
  imports: [ReactiveFormsModule],
  templateUrl: './create-quote-form.html',
  styleUrl: './create-quote-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateQuoteForm {
  private readonly api = inject(QuotesApiService);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** Emitted with the server's 201 response. */
  readonly created = output<QuoteResponse>();

  protected readonly authorMaxLength = AUTHOR_MAX_LENGTH;
  protected readonly textMaxLength = TEXT_MAX_LENGTH;

  protected readonly form = this.fb.group({
    author: ['', authorValidators],
    text: ['', textValidators],
  });

  protected readonly submitting = signal(false);
  /** True while the POST runs; the dialog uses it to refuse closing. */
  readonly busy = this.submitting.asReadonly();
  /** True after the user pressed Submit once; reset after a successful create. */
  protected readonly submitAttempted = signal(false);
  protected readonly generalError = signal<string | null>(null);

  /** Current values, for the character counters (raw length, like the backend's limit). */
  protected readonly authorValue = toSignal(this.form.controls.author.valueChanges, { initialValue: '' });
  protected readonly textValue = toSignal(this.form.controls.text.valueChanges, { initialValue: '' });

  private readonly authorInput = viewChild.required<ElementRef<HTMLInputElement>>('authorInput');
  private readonly textInput = viewChild.required<ElementRef<HTMLTextAreaElement>>('textInput');

  /** Error shown for a field, or null. Hidden until the field is touched or a submit was attempted. */
  protected fieldError(name: FieldName): string | null {
    const control = this.form.controls[name];
    if (control.valid || !(control.touched || this.submitAttempted())) {
      return null;
    }
    return createQuoteErrorMessage(FIELD_LABELS[name], control.errors);
  }

  /** Hint id always (the hint is always rendered); the error id only while the error is rendered. */
  protected describedBy(name: FieldName): string {
    const hint = `create-quote-${name}-hint`;
    return this.fieldError(name) ? `${hint} create-quote-${name}-error` : hint;
  }

  protected submit(): void {
    // Repeated clicks or Enter presses while the POST runs send nothing.
    if (this.submitting()) {
      return;
    }

    this.generalError.set(null);
    this.submitAttempted.set(true);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.submitting.set(true);
    // The raw values, exactly as typed: the backend normalises and checks them itself.
    const { author, text } = this.form.getRawValue();

    this.api
      .createQuote({ author, text })
      .pipe(
        finalize(() => this.submitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (quote) => {
          this.form.reset();
          this.submitAttempted.set(false);
          this.created.emit(quote);
        },
        error: (error: unknown) => {
          const errors = mapCreateQuoteError(error);
          this.setServerError(this.form.controls.author, errors.author);
          this.setServerError(this.form.controls.text, errors.text);
          this.generalError.set(errors.general ?? null);
          if (errors.author || errors.text) {
            this.focusFirstInvalid();
          }
        },
      });
  }

  /** Moves focus to the Author field (used when the dialog opens). */
  focusFirstField(): void {
    this.authorInput().nativeElement.focus();
  }

  /**
   * Adds the backend's message as a `server` error. Angular re-runs the
   * validators on the next edit, which replaces the errors and so clears it.
   */
  private setServerError(control: AbstractControl, message: string | undefined): void {
    if (message) {
      control.setErrors({ ...control.errors, server: message });
      control.markAsTouched();
    }
  }

  /**
   * Focus after the next render, so the error message and its aria-describedby
   * link exist when the screen reader announces the focused field.
   */
  private focusFirstInvalid(): void {
    const target = this.form.controls.author.invalid
      ? this.authorInput()
      : this.form.controls.text.invalid
        ? this.textInput()
        : null;
    if (target) {
      afterNextRender(() => target.nativeElement.focus(), { injector: this.injector });
    }
  }
}
