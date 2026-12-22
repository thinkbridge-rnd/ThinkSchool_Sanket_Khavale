import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormField, form, validate } from '@angular/forms/signals';
import { finalize } from 'rxjs';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { mapCreateQuoteError } from '../../create-quote-errors';
import {
  AUTHOR_MAX_LENGTH,
  CreateQuoteFieldLabel,
  TEXT_MAX_LENGTH,
  applyRules,
  authorValidators,
  createQuoteErrorMessage,
  textValidators,
  toErrorMap,
} from '../../create-quote-validators';
import { QuotesApiService } from '../../services/quotes-api.service';

type FieldName = 'author' | 'text';

/** Messages use the visible label text, so they match what the user sees. */
const FIELD_LABELS: Record<FieldName, CreateQuoteFieldLabel> = { author: 'Author', text: 'Quote text' };

/**
 * The Create Quote form: POST /api/quotes with Angular Signal Forms (experimental API).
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
  imports: [FormField],
  templateUrl: './create-quote-form.html',
  styleUrl: './create-quote-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateQuoteForm {
  private readonly api = inject(QuotesApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** Emitted with the server's 201 response. */
  readonly created = output<QuoteResponse>();

  protected readonly authorMaxLength = AUTHOR_MAX_LENGTH;
  protected readonly textMaxLength = TEXT_MAX_LENGTH;

  /** The form's values; Signal Forms reads and writes this signal. */
  private readonly model = signal({ author: '', text: '' });

  /** Current values, for the character counters (raw length, like the backend's limit). */
  protected readonly authorValue = computed(() => this.model().author);
  protected readonly textValue = computed(() => this.model().text);

  /** The backend's message per field after a 400. Goes back to null when that field's value changes. */
  private readonly serverErrors = {
    author: linkedSignal<string, string | null>({ source: this.authorValue, computation: () => null }),
    text: linkedSignal<string, string | null>({ source: this.textValue, computation: () => null }),
  };

  protected readonly form = form(this.model, (path) => {
    applyRules(path.author, authorValidators);
    validate(path.author, () => this.serverError('author'));
    applyRules(path.text, textValidators);
    validate(path.text, () => this.serverError('text'));
  });

  protected readonly submitting = signal(false);
  /** True while the POST runs; the dialog uses it to refuse closing. */
  readonly busy = this.submitting.asReadonly();
  /** True after the user pressed Submit once; reset after a successful create. */
  protected readonly submitAttempted = signal(false);
  protected readonly generalError = signal<string | null>(null);

  private readonly authorInput = viewChild.required<ElementRef<HTMLInputElement>>('authorInput');
  private readonly textInput = viewChild.required<ElementRef<HTMLTextAreaElement>>('textInput');

  /** Error shown for a field, or null. Hidden until the field is touched or a submit was attempted. */
  protected fieldError(name: FieldName): string | null {
    const field = this.form[name]();
    if (field.valid() || !(field.touched() || this.submitAttempted())) {
      return null;
    }
    return createQuoteErrorMessage(FIELD_LABELS[name], toErrorMap(field.errors()));
  }

  /** Hint id always (the hint is always rendered); the error id only while the error is rendered. */
  protected describedBy(name: FieldName): string {
    const hint = `create-quote-${name}-hint`;
    return this.fieldError(name) ? `${hint} create-quote-${name}-error` : hint;
  }

  /**
   * Signal Forms' own submit() is not used: it marks every field as touched even
   * when the form is valid, which this form does not do.
   */
  protected submit(event: Event): void {
    // No page navigation (ngSubmit used to do this).
    event.preventDefault();

    // Repeated clicks or Enter presses while the POST runs send nothing.
    if (this.submitting()) {
      return;
    }

    this.generalError.set(null);
    this.submitAttempted.set(true);

    if (this.form().invalid()) {
      // Marking the form itself would not reach its fields.
      this.form.author().markAsTouched();
      this.form.text().markAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.submitting.set(true);
    // The raw values, exactly as typed: the backend normalises and checks them itself.
    const { author, text } = this.model();

    this.api
      .createQuote({ author, text })
      .pipe(
        finalize(() => this.submitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (quote) => {
          this.form().reset({ author: '', text: '' });
          this.submitAttempted.set(false);
          this.created.emit(quote);
        },
        error: (error: unknown) => {
          const errors = mapCreateQuoteError(error);
          this.setServerError('author', errors.author);
          this.setServerError('text', errors.text);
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

  /** The `server` validation error of a field, or null. */
  private serverError(name: FieldName): { kind: 'server'; message: string } | null {
    const message = this.serverErrors[name]();
    return message ? { kind: 'server', message } : null;
  }

  /** Shows the backend's message on a field until its value changes (see serverErrors). */
  private setServerError(name: FieldName, message: string | undefined): void {
    if (message) {
      this.serverErrors[name].set(message);
      this.form[name]().markAsTouched();
    }
  }

  /**
   * Focus after the next render, so the error message and its aria-describedby
   * link exist when the screen reader announces the focused field.
   */
  private focusFirstInvalid(): void {
    const target = this.form.author().invalid()
      ? this.authorInput()
      : this.form.text().invalid()
        ? this.textInput()
        : null;
    if (target) {
      afterNextRender(() => target.nativeElement.focus(), { injector: this.injector });
    }
  }
}
