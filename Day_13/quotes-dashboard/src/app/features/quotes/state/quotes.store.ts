import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from '../../../core/auth/auth.service';
import { describeApiError } from '../../../core/http/api-error';
import { ToastService } from '../../../core/layout/toast/toast.service';
import {
  LikeActionResponse,
  QuoteLikeStatus,
  QuotePageResponse,
  QuoteResponse,
} from '../../../core/models/quote.models';
import { likeErrorMessage } from '../like-error-messages';
import { QuoteLikesApiService } from '../services/quote-likes-api.service';
import { QuotesApiService } from '../services/quotes-api.service';

/** The three dashboard filters from the brief. */
export type QuoteFilter = 'all' | 'most-liked' | 'random';

/**
 * One value describing the request lifecycle, so templates can use a single @switch.
 *  idle    - nothing requested yet
 *  loading - request in flight
 *  error   - request failed (see `error()`)
 *  empty   - request succeeded but the page has no items
 *  ready   - request succeeded with at least one quote
 */
export type QuotesLoadStatus = 'idle' | 'loading' | 'error' | 'empty' | 'ready';

/** Backend default and the size we request. The backend accepts 1..100. */
export const DEFAULT_PAGE_SIZE = 20;

/** A problem with a like/unlike, shown on that quote's card. Success is a toast instead. */
export interface LikeFeedback {
  kind: 'warning' | 'error' | 'login-required';
  message: string;
}

/**
 * Shared, signal-based state for the quotes feature.
 *
 * - Writable signals (private, prefixed `_`) hold the *source* state.
 * - Public read-only signals and computed values are what components read.
 * - Methods are the only way to change state.
 * - One effect fetches the page whenever page/size/auth change; a second one
 *   resets like messages when the page or the signed-in user changes.
 */
@Injectable({ providedIn: 'root' })
export class QuotesStore {
  private readonly api = inject(QuotesApiService);
  private readonly likesApi = inject(QuoteLikesApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  // ---------------------------------------------------------------------------
  // Source state: signal()
  // ---------------------------------------------------------------------------

  /** Page requested from the server (1-based). Changing it triggers a fetch. */
  private readonly _page = signal(1);
  /** Page size requested from the server. Changing it triggers a fetch. */
  private readonly _pageSize = signal(DEFAULT_PAGE_SIZE);
  /** Last successful response from GET /api/quotes, or null while loading / after an error. */
  private readonly _response = signal<QuotePageResponse | null>(null);
  /**
   * `totalCount` from the last successful response. Kept separately because
   * `_response` is cleared while a page loads; without this, totalPages drops
   * to 0 during loading and Next/Previous stop working (bug found in Phase 4).
   */
  private readonly _lastKnownTotalCount = signal(0);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  /** Raw text typed into the search box. */
  private readonly _searchQuery = signal('');
  private readonly _filter = signal<QuoteFilter>('all');
  /** Id of the quote picked by the "Random Quote" filter (picked from real loaded data). */
  private readonly _randomQuoteId = signal<number | null>(null);
  /** Bumped by reload() so the effect re-runs even when page/size did not change. */
  private readonly _reloadToken = signal(0);
  /** Ids of quotes whose like/unlike (and its like-status follow-up) is still running. */
  private readonly _likePendingIds = signal<ReadonlySet<number>>(new Set());
  /** Last like problem per quote id, shown on that quote's card. */
  private readonly _likeFeedback = signal<ReadonlyMap<number, LikeFeedback>>(new Map());

  // Read-only views: components can read but not write.
  readonly page = this._page.asReadonly();
  readonly pageSize = this._pageSize.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();
  readonly searchQuery = this._searchQuery.asReadonly();
  readonly filter = this._filter.asReadonly();
  readonly likePendingIds = this._likePendingIds.asReadonly();
  readonly likeFeedback = this._likeFeedback.asReadonly();

  // ---------------------------------------------------------------------------
  // Derived state: computed()
  // ---------------------------------------------------------------------------

  /** Quotes on the current page exactly as the API returned them. */
  readonly quotes = computed<QuoteResponse[]>(() => this._response()?.items ?? []);

  /**
   * Total quotes on the server (`totalCount`), NOT the number on this page.
   * Last value the server reported; stays stable while the next page loads.
   */
  readonly totalCount = this._lastKnownTotalCount.asReadonly();

  /** Quotes loaded on the current page (`items.length`). */
  readonly loadedCount = computed(() => this.quotes().length);

  readonly totalPages = computed(() => {
    const total = this.totalCount();
    const size = this._pageSize();
    return total === 0 || size < 1 ? 0 : Math.ceil(total / size);
  });

  readonly hasPreviousPage = computed(() => this._page() > 1);
  readonly hasNextPage = computed(() => this._page() < this.totalPages());

  /** Search text normalised once, so every quote comparison below reuses it. */
  private readonly normalizedQuery = computed(() => this._searchQuery().trim().toLowerCase());

  /** Loaded quotes whose author or text contains the search text (case-insensitive). */
  readonly searchedQuotes = computed(() => {
    const query = this.normalizedQuery();
    const quotes = this.quotes();

    if (!query) {
      return quotes;
    }

    return quotes.filter(
      (quote) =>
        quote.author.toLowerCase().includes(query) || quote.text.toLowerCase().includes(query),
    );
  });

  /** What the dashboard renders: search result with the selected filter applied. */
  readonly filteredQuotes = computed<QuoteResponse[]>(() => {
    const searched = this.searchedQuotes();

    switch (this._filter()) {
      case 'all':
        return searched;
      case 'most-liked':
        // Copy before sorting: never mutate the array held by another signal.
        // Array.sort is stable, so equal like counts keep the API order.
        return [...searched].sort((a, b) => b.likeCount - a.likeCount);
      case 'random': {
        const id = this._randomQuoteId();
        return searched.filter((quote) => quote.id === id);
      }
    }
  });

  /** Quotes remaining after search + filter. */
  readonly displayedCount = computed(() => this.filteredQuotes().length);

  /** Sum of `likeCount` across the loaded page (not the whole server). */
  readonly totalLikesOnPage = computed(() =>
    this.quotes().reduce((sum, quote) => sum + quote.likeCount, 0),
  );

  /**
   * Quote with the highest `likeCount` on the loaded page.
   * Null when no loaded quote has any likes: "most liked" with zero likes is not meaningful.
   * Ties keep the first one in API order.
   */
  readonly mostLikedQuote = computed<QuoteResponse | null>(() => {
    let best: QuoteResponse | null = null;
    for (const quote of this.quotes()) {
      if (quote.likeCount > 0 && (best === null || quote.likeCount > best.likeCount)) {
        best = quote;
      }
    }
    return best;
  });

  readonly status = computed<QuotesLoadStatus>(() => {
    if (this._loading()) return 'loading';
    if (this._error()) return 'error';
    if (this._response() === null) return 'idle';
    return this.loadedCount() === 0 ? 'empty' : 'ready';
  });

  /** The page has quotes, but none survive the search/filter. Different from an empty page. */
  readonly hasNoMatches = computed(() => this.status() === 'ready' && this.displayedCount() === 0);

  /** Only signed-in users may like. Anonymous visitors see "Log in to like" and send nothing. */
  readonly canLike = computed(() => this.auth.isAuthenticated());

  /** Changes when someone signs in or out, or a different user signs in. */
  private readonly authIdentity = computed(() => `${this.auth.authMode()}:${this.auth.displayName() ?? ''}`);

  // ---------------------------------------------------------------------------
  // Side effect: effect()
  // ---------------------------------------------------------------------------

  /**
   * Fetches the page whenever `_page`, `_pageSize`, `_reloadToken` or the auth mode change.
   *
   * The auth mode is a dependency because `isLikedByCurrentUser` depends on who
   * asks: after login or logout the same page must be fetched again. A token
   * refresh does not change the mode, so it does not refetch.
   *
   * Why an effect: calling the backend is a side effect (it leaves Angular's
   * signal graph), and it must follow the page signal automatically.
   *
   * onCleanup runs before the next execution, so a slow response for an old
   * page is cancelled and can never overwrite a newer page.
   */
  private readonly loadPageEffect = effect((onCleanup) => {
    // Only these four reads are tracked as dependencies.
    const page = this._page();
    const size = this._pageSize();
    this._reloadToken();
    this.auth.authMode();

    // Signal writes do not create dependencies, so they cannot loop this effect.
    this._loading.set(true);
    this._error.set(null);
    this._response.set(null);
    this._randomQuoteId.set(null);

    // untracked: subscribe() runs the HTTP interceptors synchronously, and they read
    // auth signals (e.g. the session in getValidAccessToken). Inside the effect those
    // reads would become dependencies, so every token refresh would refetch the page
    // (bug found in Phase 7).
    const subscription = untracked(() =>
      this.api.getQuotes({ page, size }).subscribe({
        next: (response) => {
          this._response.set(response);
          this._lastKnownTotalCount.set(response.totalCount);
          this._loading.set(false);
          if (this._filter() === 'random') {
            this.pickRandomQuote();
          }
        },
        error: (error: unknown) => {
          this._error.set(describeApiError(error));
          this._loading.set(false);
        },
      }),
    );

    onCleanup(() => subscription.unsubscribe());
  });

  /**
   * Like messages belong to one page, for one user: clear them when either changes.
   * reload() (Retry) keeps them, and so does patching a quote after a like.
   */
  private readonly resetLikeFeedbackEffect = effect(() => {
    this._page();
    this._pageSize();
    this.auth.authMode();
    this._likeFeedback.set(new Map());
  });

  // ---------------------------------------------------------------------------
  // Commands: the only way to change state
  // ---------------------------------------------------------------------------

  setSearchQuery(query: string): void {
    this._searchQuery.set(query);
    this.keepRandomQuoteInResults();
  }

  clearSearch(): void {
    this._searchQuery.set('');
    this.keepRandomQuoteInResults();
  }

  setFilter(filter: QuoteFilter): void {
    this._filter.set(filter);
    if (filter === 'random') {
      this.pickRandomQuote();
    }
  }

  /**
   * Picks a random quote from the currently searched, real loaded quotes.
   * When more than one matches, the quote already shown is left out, so
   * "Show another" always changes the quote.
   */
  pickRandomQuote(): void {
    const searched = this.searchedQuotes();
    const current = this._randomQuoteId();
    const candidates = searched.length > 1 ? searched.filter((quote) => quote.id !== current) : searched;
    if (candidates.length === 0) {
      this._randomQuoteId.set(null);
      return;
    }
    const index = Math.floor(Math.random() * candidates.length);
    this._randomQuoteId.set(candidates[index].id);
  }

  /**
   * In Random mode the shown quote must match the search. If a new search
   * excludes it, pick again from the matches; otherwise "no matches" would be
   * shown while matching quotes exist (bug found in Phase 8).
   */
  private keepRandomQuoteInResults(): void {
    if (this._filter() !== 'random') {
      return;
    }
    const id = this._randomQuoteId();
    if (id === null || !this.searchedQuotes().some((quote) => quote.id === id)) {
      this.pickRandomQuote();
    }
  }

  /**
   * Requests a page. Pages below 1 are rejected locally because the backend
   * would answer 400. There is no upper clamp: a page past the end is valid
   * on the backend (200 with `items: []`) and is shown as the 'empty' status.
   */
  goToPage(page: number): void {
    if (!Number.isInteger(page) || page < 1) {
      return;
    }
    this._page.set(page);
  }

  nextPage(): void {
    if (this.hasNextPage()) {
      this._page.update((page) => page + 1);
    }
  }

  previousPage(): void {
    if (this.hasPreviousPage()) {
      this._page.update((page) => page - 1);
    }
  }

  /**
   * Changes the page size and returns to page 1. The backend validates 1..100
   * and its 400 response is surfaced through `error()`, not hidden.
   */
  setPageSize(size: number): void {
    this._pageSize.set(size);
    this._page.set(1);
  }

  /** Re-fetches the current page (e.g. the Retry button after a failed load). */
  reload(): void {
    this._reloadToken.update((token) => token + 1);
  }

  /**
   * Likes or unlikes one loaded quote; which one depends on the server's
   * `isLikedByCurrentUser` for that quote.
   *
   *  - Anonymous: no request at all (protected endpoints are never called
   *    anonymously); the card is told to log in.
   *  - One request per quote at a time: further clicks are ignored while pending.
   *  - Nothing changes on screen until the server answers. After a 200 the
   *    card is updated from GET like-status (the server's count and state),
   *    never from a locally computed count, and a toast shows the server's message.
   *  - 401/403/404/network errors leave the quote unchanged and show a message.
   */
  async toggleLike(quoteId: number): Promise<void> {
    const quote = this.quotes().find((q) => q.id === quoteId);
    if (!quote) {
      return; // not on the loaded page
    }

    if (!this.canLike()) {
      this.setLikeFeedback(quoteId, { kind: 'login-required', message: 'Log in to like quotes.' });
      return;
    }

    if (this._likePendingIds().has(quoteId)) {
      return;
    }

    const identity = this.authIdentity();
    const action = quote.isLikedByCurrentUser ? this.likesApi.unlike(quoteId) : this.likesApi.like(quoteId);
    this.setLikePending(quoteId, true);
    this.setLikeFeedback(quoteId, null);

    try {
      let result: LikeActionResponse;
      try {
        result = await firstValueFrom(action);
      } catch (error: unknown) {
        this.setLikeFeedback(quoteId, { kind: 'error', message: likeErrorMessage(error) });
        return;
      }

      // Signed out (or another user signed in) meanwhile: do not call like-status
      // with someone else's token or anonymously. The auth change reloads the page.
      if (this.authIdentity() !== identity) {
        return;
      }

      let status: QuoteLikeStatus;
      try {
        status = await firstValueFrom(this.likesApi.likeStatus(quoteId));
      } catch (error: unknown) {
        // The change is saved, but we cannot show the server's new count: say so,
        // and keep the last count the server reported instead of guessing one.
        this.setLikeFeedback(quoteId, {
          kind: 'warning',
          message: `${result.message} The updated like count could not be loaded: ${likeErrorMessage(error)}`,
        });
        return;
      }

      if (this.authIdentity() !== identity) {
        return;
      }
      this.applyLikeStatus(quoteId, status);
      if (quote.isLikedByCurrentUser) {
        this.toast.showInfo(result.message); // unliked
      } else {
        this.toast.showSuccess(result.message);
      }
    } finally {
      this.setLikePending(quoteId, false);
    }
  }

  /** Replaces one quote's like fields with the server's values (immutably, so computed values update). */
  private applyLikeStatus(quoteId: number, status: QuoteLikeStatus): void {
    this._response.update((response) =>
      response === null
        ? null
        : {
            ...response,
            items: response.items.map((q) =>
              q.id === quoteId
                ? { ...q, likeCount: status.likeCount, isLikedByCurrentUser: status.isLikedByCurrentUser }
                : q,
            ),
          },
    );
  }

  private setLikePending(quoteId: number, pending: boolean): void {
    this._likePendingIds.update((ids) => {
      const next = new Set(ids);
      if (pending) {
        next.add(quoteId);
      } else {
        next.delete(quoteId);
      }
      return next;
    });
  }

  private setLikeFeedback(quoteId: number, feedback: LikeFeedback | null): void {
    this._likeFeedback.update((messages) => {
      const next = new Map(messages);
      if (feedback) {
        next.set(quoteId, feedback);
      } else {
        next.delete(quoteId);
      }
      return next;
    });
  }
}
