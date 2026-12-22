import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { QuoteFilter } from '../../state/quotes.store';

interface FilterOption {
  value: QuoteFilter;
  label: string;
}

/**
 * Search box and the All / Most liked / Random filter. Presentational only:
 * it shows the store's values and emits changes; the store does the filtering.
 */
@Component({
  selector: 'app-quote-toolbar',
  templateUrl: './quote-toolbar.html',
  styleUrl: './quote-toolbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteToolbar {
  readonly query = input.required<string>();
  readonly filter = input.required<QuoteFilter>();
  /** How many loaded quotes the search runs over (the search is local to the page). */
  readonly loadedCount = input.required<number>();

  readonly queryChange = output<string>();
  readonly clearSearch = output<void>();
  readonly filterChange = output<QuoteFilter>();
  /** "Show another" in Random mode. */
  readonly pickRandom = output<void>();

  protected readonly filters: readonly FilterOption[] = [
    { value: 'all', label: 'All quotes' },
    { value: 'most-liked', label: 'Most liked' },
    { value: 'random', label: 'Random quote' },
  ];
}
