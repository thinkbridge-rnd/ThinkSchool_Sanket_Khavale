import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { CreateQuoteForm } from '../create-quote-form/create-quote-form';

/** How long the success toast stays on screen. */
export const TOAST_DURATION_MS = 5000;

/**
 * The "Create Quote" button, its popup and the success toast.
 *
 * - Signed out: a "Login to Create Quote" button that goes to /login.
 * - Signed in: the button opens a native modal <dialog> (showModal gives the
 *   centred top layer, the inert page behind it and the focus trap). It holds
 *   the existing CreateQuoteForm, which stays alive while the dialog is closed,
 *   so typed values survive closing and reopening.
 * - Close button, Escape and a backdrop click close it, but never while the POST runs.
 * - Focus: into the Author field on open, back to the Create Quote button on close.
 * - Success: the dialog closes, a bottom-right toast says so (polite live region)
 *   and disappears after TOAST_DURATION_MS; `created` lets the dashboard reload.
 */
@Component({
  selector: 'app-create-quote-dialog',
  imports: [NgTemplateOutlet, RouterLink, CreateQuoteForm],
  templateUrl: './create-quote-dialog.html',
  styleUrl: './create-quote-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateQuoteDialog {
  /** Signed in: show the button and popup. Signed out: show the login button. */
  readonly canCreate = input.required<boolean>();
  /** Emitted with the server's 201 response, after the dialog has closed. */
  readonly created = output<QuoteResponse>();

  protected readonly isOpen = signal(false);
  protected readonly toastMessage = signal<string | null>(null);

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly form = viewChild(CreateQuoteForm);

  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.toastTimer));
  }

  /** The POST is running: the dialog must stay open. */
  protected busy(): boolean {
    return this.form()?.busy() ?? false;
  }

  protected open(): void {
    const dialog = this.dialog()?.nativeElement;
    if (!dialog || dialog.open) {
      return;
    }
    dialog.showModal();
    this.isOpen.set(true);
    this.form()?.focusFirstField();
  }

  /** Close button, Escape and backdrop all come here. Refused while submitting. */
  protected close(): void {
    if (this.busy()) {
      return;
    }
    this.closeDialog();
  }

  /** Escape: the browser would close the dialog itself; decide here instead. */
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.close();
  }

  /**
   * Escape keydown is also stopped: some browsers close a modal dialog on a
   * repeated Escape even when `cancel` is prevented.
   */
  protected onEscape(event: Event): void {
    event.preventDefault();
    this.close();
  }

  /** The dialog has no padding and its panel fills it, so a click on the dialog itself is on the backdrop. */
  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) {
      this.close();
    }
  }

  /**
   * The dialog closed by some other route (e.g. browser back gesture). Keep the
   * state in step, and reopen it if a submission is still running.
   */
  protected onDialogClosed(): void {
    // Our own close (closeDialog) clears isOpen first: nothing to do. Checking this
    // BEFORE busy() matters: on success the form emits `created` while its
    // submitting flag is still true, and the dialog must not reopen then.
    if (!this.isOpen()) {
      return;
    }
    if (this.busy()) {
      this.dialog()?.nativeElement.showModal();
      return;
    }
    this.isOpen.set(false);
    this.trigger()?.nativeElement.focus();
  }

  protected onCreated(quote: QuoteResponse): void {
    this.closeDialog();
    this.showToast('Quote created successfully!');
    this.created.emit(quote);
  }

  protected dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.toastMessage.set(null);
  }

  private closeDialog(): void {
    const dialog = this.dialog()?.nativeElement;
    this.isOpen.set(false);
    if (dialog?.open) {
      dialog.close();
    }
    this.trigger()?.nativeElement.focus();
  }

  private showToast(message: string): void {
    clearTimeout(this.toastTimer);
    this.toastMessage.set(message);
    this.toastTimer = setTimeout(() => this.toastMessage.set(null), TOAST_DURATION_MS);
  }
}
