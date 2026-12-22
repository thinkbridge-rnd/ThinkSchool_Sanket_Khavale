import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { StateMessage } from '../../../../shared/components/state-message/state-message';
import { QuoteDetailStatus } from '../../state/quote-detail.store';

/**
 * The quote detail modal: a native <dialog> opened with showModal() while a quote
 * is selected (status is not 'idle'). Inside, one @switch over the detail status
 * (loading, error + Retry, not found, or the quote).
 *
 * Presentational only: everything comes from inputs; actions are emitted. Close,
 * Escape and a backdrop click all emit `dismiss`; the parent clears the selection,
 * the status becomes 'idle' and the effect below closes the dialog. The browser
 * gives showModal() the focus trap, the inert page behind it and focus return.
 */
@Component({
  selector: 'app-quote-detail',
  imports: [StateMessage],
  templateUrl: './quote-detail.html',
  styleUrl: './quote-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteDetail {
  readonly status = input.required<QuoteDetailStatus>();
  readonly quote = input<QuoteResponse | null>(null);
  readonly error = input<string | null>(null);
  /** Signed in: the panel also says whether the current user likes the quote. */
  readonly canLike = input(false);

  readonly retry = output<void>();
  readonly dismiss = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  /** The modal is open exactly while a quote is selected. */
  protected readonly isOpen = computed(() => this.status() !== 'idle');

  /** Keeps the native dialog in step with `isOpen`. */
  private readonly syncDialogEffect = effect(() => {
    const dialog = this.dialog().nativeElement;
    if (this.isOpen() && !dialog.open) {
      dialog.showModal();
      // Land on the heading, so screen readers announce the modal before its content.
      this.heading().nativeElement.focus();
    } else if (!this.isOpen() && dialog.open) {
      dialog.close();
    }
  });

  protected readonly likeCountLabel = computed(() => {
    const count = this.quote()?.likeCount ?? 0;
    return count === 1 ? '1 like' : `${count} likes`;
  });

  /** Escape: do not let the browser close the dialog behind the state's back; ask the parent instead. */
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.dismiss.emit();
  }

  /**
   * The dialog element itself has no padding and its content fills it, so a click
   * whose target is the dialog element can only be on the backdrop.
   */
  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.dismiss.emit();
    }
  }
}
