import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormField, form, validate } from '@angular/forms/signals';

import { trimText } from '../../../quotes/create-quote-validators';

/** Backend rule (Collection constructor), checked on the trimmed name. */
export const NAME_MIN_LENGTH = 3;
export const NAME_MAX_LENGTH = 80;

/** Name of a new collection. The parent sends it and passes back `busy` and `error`. */
@Component({
  selector: 'app-create-collection-form',
  imports: [FormField],
  templateUrl: './create-collection-form.html',
  styleUrl: './create-collection-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateCollectionForm {
  readonly busy = input(false);
  /** Why the last attempt failed; the typed name is kept. */
  readonly error = input<string | null>(null);
  /** The trimmed, valid name. */
  readonly submitted = output<string>();

  protected readonly minLength = NAME_MIN_LENGTH;
  protected readonly maxLength = NAME_MAX_LENGTH;

  private readonly model = signal({ name: '' });
  protected readonly form = form(this.model, (path) => {
    validate(path.name, ({ value }) => {
      const { length } = trimText(value());
      if (length === 0) return { kind: 'required' };
      return length < NAME_MIN_LENGTH || length > NAME_MAX_LENGTH ? { kind: 'length' } : null;
    });
  });

  private readonly submitAttempted = signal(false);
  private readonly nameInput = viewChild.required<ElementRef<HTMLInputElement>>('nameInput');

  protected readonly nameError = computed(() => {
    const field = this.form.name();
    if (field.valid() || !(field.touched() || this.submitAttempted())) return null;
    return field.errors()[0]?.kind === 'required'
      ? 'Name is required.'
      : `Name must be ${NAME_MIN_LENGTH} to ${NAME_MAX_LENGTH} characters.`;
  });

  protected submit(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    this.submitAttempted.set(true);
    if (this.form().invalid()) {
      this.nameInput().nativeElement.focus();
      return;
    }
    this.submitted.emit(trimText(this.model().name));
  }
}
