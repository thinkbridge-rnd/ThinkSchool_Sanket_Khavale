import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';

import { describeApiError } from '../../../../core/http/api-error';
import { QuotePageResponse, QuoteResponse } from '../../../../core/models/quote.models';
import { StateMessage } from '../../../../shared/components/state-message/state-message';
import { QuotePagination } from '../../../quotes/components/quote-pagination/quote-pagination';
import { QuotesApiService } from '../../../quotes/services/quotes-api.service';

const DEFAULT_PAGE_SIZE = 10;

/**
 * Existing quotes, page by page, each with an "Add" button. It loads its own pages, so the
 * dashboard's page, search and filter (QuotesStore) are not affected.
 */
@Component({
  selector: 'app-collection-quote-picker',
  imports: [QuotePagination, StateMessage],
  templateUrl: './collection-quote-picker.html',
  styleUrl: './collection-quote-picker.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CollectionQuotePicker {
  private readonly api = inject(QuotesApiService);

  /** Quotes that are already in the collection. */
  readonly addedIds = input.required<ReadonlySet<number>>();
  /** Another operation is running, or the collection is full. */
  readonly locked = input(false);
  /** The quote being added now. */
  readonly pendingId = input<number | null>(null);
  readonly failedId = input<number | null>(null);
  readonly failureMessage = input<string | null>(null);

  readonly add = output<QuoteResponse>();

  protected readonly page = signal(1);
  protected readonly pageSize = signal(DEFAULT_PAGE_SIZE);
  private readonly reloadToken = signal(0);
  protected readonly response = signal<QuotePageResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  /** Kept while the next page loads, so the pagination does not disappear. */
  private readonly totalCount = signal(0);
  protected readonly totalPages = computed(() => Math.ceil(this.totalCount() / this.pageSize()));

  private readonly loadPageEffect = effect((onCleanup) => {
    const query = { page: this.page(), size: this.pageSize() };
    this.reloadToken();
    this.response.set(null);
    this.error.set(null);

    // untracked: the interceptors read auth signals while subscribing (see QuotesStore).
    const subscription = untracked(() =>
      this.api.getQuotes(query).subscribe({
        next: (response) => {
          this.response.set(response);
          this.totalCount.set(response.totalCount);
        },
        error: (error: unknown) => this.error.set(describeApiError(error)),
      }),
    );
    onCleanup(() => subscription.unsubscribe());
  });

  protected canAdd(quoteId: number): boolean {
    return !this.locked() && !this.addedIds().has(quoteId);
  }

  protected buttonLabel(quoteId: number): string {
    if (this.addedIds().has(quoteId)) return 'Added';
    return this.pendingId() === quoteId ? 'Adding…' : 'Add';
  }

  protected onAdd(quote: QuoteResponse): void {
    if (this.canAdd(quote.id)) this.add.emit(quote);
  }

  protected goTo(page: number): void {
    this.page.set(page);
  }

  protected setPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(1);
  }

  protected reload(): void {
    this.reloadToken.update((token) => token + 1);
  }
}
