import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { AuthService } from '../../../../core/auth/auth.service';
import { StateMessage } from '../../../../shared/components/state-message/state-message';
import { QuoteDetailStatus, QuoteDetailStore } from '../../state/quote-detail.store';

/** 'invalid': the URL does not contain a usable quote id, so nothing is requested. */
type QuoteDetailView = QuoteDetailStatus | 'invalid';

/**
 * One quote at `/quotes/:id`. The URL decides which quote is shown; QuoteDetailStore
 * loads it and handles errors, retries and stale responses.
 */
@Component({
  selector: 'app-quote-detail-page',
  imports: [RouterLink, StateMessage],
  templateUrl: './quote-detail-page.html',
  styleUrl: './quote-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteDetailPage {
  protected readonly store = inject(QuoteDetailStore);
  /** The user can log out while reading; "Your like" then no longer applies. */
  protected readonly isAuthenticated = inject(AuthService).isAuthenticated;

  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  /** Follows the URL: Angular reuses this component when only the id changes. */
  private readonly quoteId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => parseQuoteId(params.get('id')))),
    { requireSync: true },
  );

  protected readonly view = computed<QuoteDetailView>(() => {
    const id = this.quoteId();
    if (id === null) return 'invalid';
    // The store is shared: never show its state for a quote other than the one in the URL.
    return this.store.selectedId() === id ? this.store.status() : 'loading';
  });

  protected readonly likeCountLabel = computed(() => {
    const count = this.store.quote()?.likeCount ?? 0;
    return count === 1 ? '1 like' : `${count} likes`;
  });

  private readonly selectQuoteEffect = effect(() => {
    const id = this.quoteId();
    untracked(() => (id === null ? this.store.clearSelection() : this.store.select(id)));
  });

  constructor() {
    // Land on the heading, so screen readers announce the new page.
    afterNextRender(() => this.heading().nativeElement.focus());
    // Cancels a pending request, and makes the next visit load fresh data.
    inject(DestroyRef).onDestroy(() => this.store.clearSelection());
  }
}

/** Digits only, so '1.5', '-1', '1e3' and '0x10' are refused rather than converted. */
function parseQuoteId(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
