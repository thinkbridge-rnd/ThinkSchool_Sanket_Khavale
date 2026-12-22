import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { StateMessage } from '../../../../shared/components/state-message/state-message';
import { LikeFeedback, QuotesLoadStatus } from '../../state/quotes.store';
import { QuoteCard } from '../quote-card/quote-card';

/** Placeholder cards shown while a page loads. */
const SKELETON_COUNT = 6;

/**
 * The quote area of the dashboard, one @switch over the request status:
 * loading skeletons, error + Retry, empty page, no search matches, or the cards.
 * Presentational only: everything comes from inputs; actions are emitted.
 */
@Component({
  selector: 'app-quote-list',
  imports: [QuoteCard, StateMessage],
  templateUrl: './quote-list.html',
  styleUrl: './quote-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteList {
  readonly status = input.required<QuotesLoadStatus>();
  readonly error = input<string | null>(null);
  /** Quotes after search and filter. */
  readonly quotes = input.required<readonly QuoteResponse[]>();
  readonly searchQuery = input('');
  readonly page = input.required<number>();
  readonly canLike = input.required<boolean>();
  readonly likePendingIds = input.required<ReadonlySet<number>>();
  readonly likeFeedback = input.required<ReadonlyMap<number, LikeFeedback>>();
  /** Id of the quote open in the detail panel (it may not be on this page). */
  readonly selectedId = input<number | null>(null);

  readonly retry = output<void>();
  readonly clearSearch = output<void>();
  readonly firstPage = output<void>();
  readonly toggleLike = output<number>();
  readonly viewDetails = output<number>();

  protected readonly skeletons = Array.from({ length: SKELETON_COUNT }, (_, index) => index);

  protected readonly noMatchTitle = computed(() => `No quotes match “${this.searchQuery().trim()}”`);
}
