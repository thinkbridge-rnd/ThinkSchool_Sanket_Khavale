import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * Previous / Next and "Page X of Y", from the store's page and the API's
 * totalCount. Presentational only.
 */
@Component({
  selector: 'app-quote-pagination',
  templateUrl: './quote-pagination.html',
  styleUrl: './quote-pagination.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuotePagination {
  readonly page = input.required<number>();
  readonly totalPages = input.required<number>();
  readonly hasPrevious = input.required<boolean>();
  readonly hasNext = input.required<boolean>();

  readonly previous = output<void>();
  readonly next = output<void>();
}
