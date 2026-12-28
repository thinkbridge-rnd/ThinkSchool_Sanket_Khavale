import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { StatCard } from '../../../../shared/components/stat-card/stat-card';

/** Numbers behind the summary, all taken from the last real API response. */
export interface QuoteSummary {
  /** `totalCount` from the API: every quote on the server. */
  totalOnServer: number;
  /** Quotes on the loaded page (`items.length`). */
  loadedOnPage: number;
  /** Quotes left after search and filter. */
  showing: number;
  /** Sum of `likeCount` over the loaded page. */
  likesOnPage: number;
  page: number;
  totalPages: number;
}

/** A blank line (no-break space), so the cards do not grow when the page number arrives. */
const NO_HINT_YET = '\u00a0';

/**
 * Four summary cards. The server total and the page counts are kept apart on
 * purpose: 10,000 quotes on the server is not 20 quotes on this page.
 * With no data every card shows a grey bar while loading and a dash after an error, never 0.
 */
@Component({
  selector: 'app-summary-cards',
  imports: [StatCard],
  templateUrl: './summary-cards.html',
  styleUrl: './summary-cards.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SummaryCards {
  readonly summary = input.required<QuoteSummary | null>();
  readonly loading = input(false);

  protected readonly pageHint = computed(() => {
    const summary = this.summary();
    if (!summary) {
      return NO_HINT_YET;
    }
    return summary.totalPages > 0
      ? `Page ${summary.page} of ${summary.totalPages}`
      : 'No quotes on the server';
  });
}
