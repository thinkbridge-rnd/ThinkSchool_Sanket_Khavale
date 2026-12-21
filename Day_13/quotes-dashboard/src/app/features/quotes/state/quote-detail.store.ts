import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { AuthService } from '../../../core/auth/auth.service';
import { describeApiError } from '../../../core/http/api-error';
import { QuoteResponse } from '../../../core/models/quote.models';
import { QuotesApiService } from '../services/quotes-api.service';

/**
 * Lifecycle of the detail panel, one value so the template can use a single @switch.
 *  idle      - no quote selected (the panel's empty state)
 *  loading   - GET /api/quotes/{id} in flight for the selected id
 *  error     - the request failed (see `error()`); Retry is possible
 *  not-found - the backend answered 404: no quote has that id
 *  ready     - `quote()` holds the selected quote
 */
export type QuoteDetailStatus = 'idle' | 'loading' | 'error' | 'not-found' | 'ready';

/**
 * Signal-based state for the quote detail panel (GET /api/quotes/{id}).
 *
 * Same shape as QuotesStore: private writable signals, public read-only views,
 * one effect that fetches, and commands as the only way to change state.
 *
 * Stale responses: when the user selects another quote while a request is still
 * pending, the old response must never replace the new selection. Two guards:
 *  1. onCleanup unsubscribes the previous request when the effect re-runs, which
 *     cancels the HTTP call.
 *  2. Effects run later than the select() call that dirtied them, so an old
 *     response can still arrive in between. Every callback therefore checks that
 *     its id is still the selected one before writing anything.
 */
@Injectable({ providedIn: 'root' })
export class QuoteDetailStore {
  private readonly api = inject(QuotesApiService);
  private readonly auth = inject(AuthService);

  private readonly _selectedId = signal<number | null>(null);
  private readonly _quote = signal<QuoteResponse | null>(null);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  private readonly _notFound = signal(false);
  /** Bumped by reload() so the effect re-runs for the same id. */
  private readonly _reloadToken = signal(0);

  readonly selectedId = this._selectedId.asReadonly();
  readonly quote = this._quote.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  readonly status = computed<QuoteDetailStatus>(() => {
    if (this._selectedId() === null) return 'idle';
    if (this._loading()) return 'loading';
    if (this._error()) return 'error';
    if (this._notFound()) return 'not-found';
    return this._quote() === null ? 'loading' : 'ready';
  });

  /**
   * Fetches the selected quote whenever the selection, the reload token or the
   * auth mode change. The auth mode matters because `isLikedByCurrentUser`
   * depends on who asks (same reason as in QuotesStore).
   */
  private readonly loadDetailEffect = effect((onCleanup) => {
    const id = this._selectedId();
    this._reloadToken();
    this.auth.authMode();

    this.resetResult(id !== null);
    if (id === null) {
      return;
    }

    // untracked: the interceptors read auth signals while subscribing (see QuotesStore).
    const subscription = untracked(() =>
      this.api.getQuoteById(id).subscribe({
       next: (quote) => {
		if (this._selectedId() !== id) {
			return; // a newer selection owns the panel
		}

		if (quote === null) {
			this._error.set('The API returned an empty quote response.');
			this._loading.set(false);
			return;
		}

		this._quote.set(quote);
		this._loading.set(false);
	},
        error: (error: unknown) => {
          if (this._selectedId() !== id) {
            return;
          }
          if (error instanceof HttpErrorResponse && error.status === 404) {
            this._notFound.set(true);
          } else {
            this._error.set(describeApiError(error));
          }
          this._loading.set(false);
        },
      }),
    );

    onCleanup(() => subscription.unsubscribe());
  });

  /**
   * Shows one quote in the detail panel. The previous quote is cleared at once,
   * so the panel never shows the old quote under the new selection while the
   * effect has not run yet.
   */
  select(id: number): void {
    if (!Number.isInteger(id) || id < 1 || id === this._selectedId()) {
      return;
    }
    this._selectedId.set(id);
    this.resetResult(true);
  }

  /** Closes the panel (back to the 'idle' empty state) and cancels any pending request. */
  clearSelection(): void {
    this._selectedId.set(null);
    this.resetResult(false);
  }

  /** Re-fetches the selected quote (Retry, or after its likes changed). */
  reload(): void {
    if (this._selectedId() !== null) {
      this._reloadToken.update((token) => token + 1);
    }
  }

  private resetResult(loading: boolean): void {
    this._quote.set(null);
    this._error.set(null);
    this._notFound.set(false);
    this._loading.set(loading);
  }
}
