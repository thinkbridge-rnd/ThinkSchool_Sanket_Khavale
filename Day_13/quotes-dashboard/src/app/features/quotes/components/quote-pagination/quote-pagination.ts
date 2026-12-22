import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * Previous / Next navigation, page status, and page-size selection.
 * Presentational only.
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
  readonly pageSize = input.required<number>();

  readonly previous = output<void>();
  readonly next = output<void>();
  readonly pageSizeChange = output<number>();

  onPageSizeChange(event: Event): void {
    const size = Number((event.target as HTMLSelectElement).value);
    this.pageSizeChange.emit(size);
  }
}
