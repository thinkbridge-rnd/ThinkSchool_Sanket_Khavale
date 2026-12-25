import { DestroyRef, Injectable, inject, signal } from '@angular/core';

/** How long a toast stays on screen, unless it is dismissed or pushed out earlier. */
export const TOAST_DURATION_MS = 5000;
/** When one more arrives, the oldest leaves. */
export const MAX_TOASTS = 3;

/** success: green; info: blue, for something undone or ended; error: red. */
export type ToastVariant = 'success' | 'info' | 'error';

/** An object, not a plain string: showing the same text twice gives two toasts. */
export interface ToastMessage {
  readonly text: string;
  readonly variant: ToastVariant;
  /** It pushed the oldest toast out, so it waits for that one to fade before entering. */
  readonly replacesOldest: boolean;
}

/**
 * Short messages for the whole app, oldest first, at most MAX_TOASTS at a time.
 * ToastRegion (in the app shell) shows and animates them. An error that belongs to
 * something on the page stays next to it instead.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly _toasts = signal<readonly ToastMessage[]>([]);
  /** One timer per toast on screen; always cleared together with its toast. */
  private readonly timers = new Map<ToastMessage, ReturnType<typeof setTimeout>>();

  readonly toasts = this._toasts.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.timers.forEach((timer) => clearTimeout(timer));
      this.timers.clear();
    });
  }

  showSuccess(text: string): void {
    this.show('success', text);
  }

  showInfo(text: string): void {
    this.show('info', text);
  }

  showError(text: string): void {
    this.show('error', text);
  }

  private show(variant: ToastVariant, text: string): void {
    const replacesOldest = this._toasts().length >= MAX_TOASTS;
    if (replacesOldest) {
      this.dismiss(this._toasts()[0]);
    }
    const toast: ToastMessage = { text, variant, replacesOldest };
    this._toasts.update((toasts) => [...toasts, toast]);
    this.timers.set(
      toast,
      setTimeout(() => this.dismiss(toast), TOAST_DURATION_MS),
    );
  }

  dismiss(toast: ToastMessage): void {
    clearTimeout(this.timers.get(toast));
    this.timers.delete(toast);
    this._toasts.update((toasts) => toasts.filter((other) => other !== toast));
  }
}
