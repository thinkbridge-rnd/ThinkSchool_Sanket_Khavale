import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AuthService } from '../../../../core/auth/auth.service';
import { CreateQuoteDialog } from '../../components/create-quote-dialog/create-quote-dialog';
import { QuoteList } from '../../components/quote-list/quote-list';
import { QuotePagination } from '../../components/quote-pagination/quote-pagination';
import { QuoteToolbar } from '../../components/quote-toolbar/quote-toolbar';
import { QuoteSummary, SummaryCards } from '../../components/summary-cards/summary-cards';
import { QuotesStore } from '../../state/quotes.store';

/**
 * The dashboard at `/`. It owns no data: QuotesStore holds the quotes, search,
 * filter, page and like state; AuthService holds who is signed in. This page
 * wires them to presentational components and derives the summary. Quote details
 * are a page of their own, at `/quotes/:id`.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink, SummaryCards, QuoteToolbar, CreateQuoteDialog, QuoteList, QuotePagination],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage {
  protected readonly store = inject(QuotesStore);
  private readonly auth = inject(AuthService);

  protected readonly isAuthenticated = this.auth.isAuthenticated;
  protected readonly displayName = this.auth.displayName;
  /** Why the last session ended (e.g. refresh rejected); shown while signed out. */
  protected readonly sessionError = this.auth.sessionError;

  private readonly resultsHeading = viewChild.required<ElementRef<HTMLElement>>('resultsHeading');

  /**
   * Summary numbers exist only once a page has loaded. While loading or after an
   * error the response is gone, so the cards show a shimmer or a dash, not a false 0.
   */
  protected readonly summary = computed<QuoteSummary | null>(() => {
    const status = this.store.status();
    if (status !== 'ready' && status !== 'empty') {
      return null;
    }
    return {
      totalOnServer: this.store.totalCount(),
      loadedOnPage: this.store.loadedCount(),
      showing: this.store.displayedCount(),
      likesOnPage: this.store.totalLikesOnPage(),
      page: this.store.page(),
      totalPages: this.store.totalPages(),
    };
  });

  /** 'idle' is the moment before the first request starts. */
  protected readonly summaryLoading = computed(() => {
    const status = this.store.status();
    return status === 'idle' || status === 'loading';
  });

  protected previousPage(): void {
    this.store.previousPage();
    this.focusResults();
  }

  protected nextPage(): void {
    this.store.nextPage();
    this.focusResults();
  }

  protected firstPage(): void {
    this.store.goToPage(1);
    this.focusResults();
  }

  /**
   * After a page change the pagination buttons are at the bottom of a list that
   * is being replaced. Moving focus to the results heading brings keyboard and
   * screen-reader users (and the scroll position) back to the top of the new page.
   */
  private focusResults(): void {
    this.resultsHeading().nativeElement.focus();
  }
}
