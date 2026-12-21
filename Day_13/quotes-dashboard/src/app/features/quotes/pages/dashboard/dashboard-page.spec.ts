/**
 * DashboardPage against the REAL QuotesApi (http://localhost:5029): summary,
 * search, filters, pagination, loading/error/empty/no-match states, Retry,
 * and the like button wired to the store. Expected values are read from the
 * same real API (a direct fetch), never written into the test.
 *
 * "API unreachable" is a real network failure (requests routed to a closed port).
 * The signed-in test uses QE_TEST_EMAIL / QE_TEST_PASSWORD (SKIPPED without them)
 * and restores the quote's original like state. It toggles the LAST quote on
 * page 1, because quotes.store.likes.integration.spec.ts (which Vitest may run
 * in parallel, as the same user) toggles the first one.
 */
import { HttpInterceptorFn, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { AuthApiService } from '../../../../core/auth/auth-api.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { RefreshTokenStorage } from '../../../../core/auth/refresh-token-storage';
import { authInterceptor } from '../../../../core/interceptors/auth.interceptor';
import { QuotePageResponse, QuoteResponse } from '../../../../core/models/quote.models';
import { QuoteLikesApiService } from '../../services/quote-likes-api.service';
import { QuoteDetailStore } from '../../state/quote-detail.store';
import { installDialogTestDouble } from '../../../../../testing/dialog-test-double';
import { DEFAULT_PAGE_SIZE, QuotesStore } from '../../state/quotes.store';
import { DashboardPage } from './dashboard-page';

const BACKEND = 'http://localhost:5029';
const DEAD_PORT = 'http://localhost:59999';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const EMAIL = env['QE_TEST_EMAIL'] ?? '';
const PASSWORD = env['QE_TEST_PASSWORD'] ?? '';
const haveCredentials = EMAIL.length > 0 && PASSWORD.length > 0;

let apiDown = false;
const routeTo: HttpInterceptorFn = (req, next) =>
  req.url.startsWith('/api/') ? next(req.clone({ url: (apiDown ? DEAD_PORT : BACKEND) + req.url })) : next(req);

/** The real API's answer for a page, fetched directly (anonymously), to compare the UI with. */
async function apiPage(page: number): Promise<QuotePageResponse> {
  const response = await fetch(`${BACKEND}/api/quotes?page=${page}&size=${DEFAULT_PAGE_SIZE}`);
  expect(response.ok).toBe(true);
  return (await response.json()) as QuotePageResponse;
}

let backendUp = false;
beforeAll(async () => {
  installDialogTestDouble(); // jsdom has no <dialog>.showModal()
  try {
    backendUp = (await fetch(`${BACKEND}/health`)).ok;
  } catch {
    backendUp = false;
  }
});

describe('DashboardPage (integration, real backend)', () => {
  let fixture: ComponentFixture<DashboardPage>;
  let store: QuotesStore;
  let el: HTMLElement;

  /** Re-render until `condition` holds (real HTTP is in flight meanwhile). */
  async function waitFor(condition: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 400; i++) {
      await fixture.whenStable();
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for: ${what}`);
  }

  const text = () => el.textContent ?? '';
  const cards = () => Array.from(el.querySelectorAll('app-quote-card'));
  const cardAuthors = () => cards().map((card) => card.querySelector('.quote-card__author')?.textContent?.trim());
  const cardTexts = () => cards().map((card) => card.querySelector('.quote-card__text')?.textContent?.trim());
  const buttons = (label: string) =>
    Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.trim() === label);
  /** Value text of the summary card with this label. */
  const stat = (label: string) => {
    const card = Array.from(el.querySelectorAll('app-stat-card')).find(
      (c) => c.querySelector('.stat-card__label')?.textContent?.trim() === label,
    );
    return card?.querySelector('.stat-card__value')?.textContent?.trim();
  };
  const searchInput = () => el.querySelector<HTMLInputElement>('#quote-search')!;
  const filterRadio = (label: string) =>
    Array.from(el.querySelectorAll<HTMLLabelElement>('.segmented__option'))
      .find((option) => option.textContent?.trim() === label)!
      .querySelector<HTMLInputElement>('input')!;
  const previousButton = () => el.querySelector<HTMLButtonElement>('.pagination__previous')!;
  const nextButton = () => el.querySelector<HTMLButtonElement>('.pagination__next')!;
  const pageStatus = () => el.querySelector('.pagination__status')?.textContent?.replace(/\s+/g, ' ').trim();

  async function type(value: string): Promise<void> {
    const input = searchInput();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  beforeEach((ctx) => {
    if (!backendUp) ctx.skip();
    apiDown = false;
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideRouter([]),
        provideHttpClient(withFetch(), withInterceptors([authInterceptor, routeTo])),
      ],
    });
    store = TestBed.inject(QuotesStore);
  });

  afterEach(async () => {
    apiDown = false;
    const leftover = TestBed.inject(RefreshTokenStorage).read();
    if (leftover) await firstValueFrom(TestBed.inject(AuthApiService).logout({ refreshToken: leftover })).catch(() => {});
    sessionStorage.clear();
  });

  async function createReady(): Promise<void> {
    fixture = TestBed.createComponent(DashboardPage);
    el = fixture.nativeElement as HTMLElement;
    await waitFor(() => store.status() === 'ready', 'quotes loaded');
  }

  it('anonymous: skeletons and dashes while loading, then real quotes, the real summary and login prompts', async () => {
    fixture = TestBed.createComponent(DashboardPage);
    el = fixture.nativeElement as HTMLElement;
    // whenStable() would wait for the HTTP request itself, so render synchronously to see 'loading'.
    TestBed.tick();
    fixture.detectChanges();
    expect(store.status()).toBe('loading');
    expect(text()).toContain('Loading quotes…');
    expect(el.querySelectorAll('.skeleton-card').length).toBeGreaterThan(0);
    expect(stat('Quotes on server')).toContain('Not loaded yet'); // a dash, never a fake 0
    expect(el.querySelector('app-quote-pagination')).toBeNull();

    await waitFor(() => store.status() === 'ready', 'quotes loaded');
    const api = await apiPage(1);

    expect(el.querySelectorAll('.skeleton-card')).toHaveLength(0);
    expect(cardTexts()).toEqual(api.items.map((q) => q.text));
    expect(el.querySelectorAll('a.quote-card__login')).toHaveLength(api.items.length);
    expect(buttons('Like')).toHaveLength(0);
    expect(buttons('Unlike')).toHaveLength(0);
    expect(el.querySelector('.hero__welcome')?.textContent).toContain('to like quotes');
    expect(el.querySelector('.hero__welcome a[href="/login"]')).not.toBeNull();
    expect(el.querySelector('.hero__welcome a[href="/register"]')).not.toBeNull();

    // Summary = the real API's numbers; the server total and the page count stay distinct.
    // Like counts can change between two reads: other spec files like/unlike page-1
    // quotes on the same server, in parallel. So the likes total is checked against
    // the real response this page loaded (same quotes as the direct fetch).
    expect(store.quotes().map((q) => q.id)).toEqual(api.items.map((q) => q.id));
    const likes = store.quotes().reduce((sum, q) => sum + q.likeCount, 0);
    expect(stat('Quotes on server')).toBe(api.totalCount.toLocaleString('en-US'));
    expect(stat('Loaded on this page')).toBe(String(api.items.length));
    expect(stat('Showing')).toBe(String(api.items.length));
    expect(stat('Likes on this page')).toBe(String(likes));
    expect(text()).toContain(`Page 1 of ${Math.ceil(api.totalCount / DEFAULT_PAGE_SIZE)}`);
    console.log('[verify] summary vs API: total', stat('Quotes on server'), '| loaded', stat('Loaded on this page'), '| likes', stat('Likes on this page'));
  });

  it('API unreachable: error message + Retry, no summary numbers, no pagination; Retry recovers', async () => {
    apiDown = true;
    fixture = TestBed.createComponent(DashboardPage);
    el = fixture.nativeElement as HTMLElement;
    await waitFor(() => store.status() === 'error', 'error state');

    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Cannot reach the server');
    expect(buttons('Retry')).toHaveLength(1);
    expect(cards()).toHaveLength(0);
    expect(stat('Quotes on server')).toContain('Not loaded yet');
    expect(el.querySelector('app-quote-pagination')).toBeNull();

    apiDown = false;
    buttons('Retry')[0].click();
    await waitFor(() => store.status() === 'ready', 'ready after retry');

    expect(cards().length).toBeGreaterThan(0);
    expect(buttons('Retry')).toHaveLength(0);
  });

  it('search box: matches by author, by quote text, and shows a no-match state with Clear search', async () => {
    await createReady();
    const loaded = store.quotes();

    // Author (from real data), typed in lower case.
    const author = loaded[loaded.length - 1].author;
    await type(author.toLowerCase());
    // The documented rule: author OR text contains the search, ignoring case.
    const matches = (query: string) =>
      loaded.filter((q) => q.author.toLowerCase().includes(query) || q.text.toLowerCase().includes(query));
    const byAuthor = matches(author.toLowerCase());
    expect(cardTexts()).toEqual(byAuthor.map((q) => q.text));
    expect(cardAuthors()).toContain(author);
    expect(stat('Showing')).toBe(String(byAuthor.length));
    expect(stat('Loaded on this page')).toBe(String(loaded.length)); // search does not change what was loaded

    // A fragment of a quote's text.
    const fragment = loaded[0].text.split(' ').slice(1, 4).join(' ');
    await type(fragment);
    expect(cards().length).toBeGreaterThan(0);
    expect(cardTexts()).toEqual(matches(fragment.toLowerCase()).map((q) => q.text));
    expect(cardTexts()).toContain(loaded[0].text);

    // No match.
    await type('zz-no-such-quote-zz');
    expect(cards()).toHaveLength(0);
    expect(text()).toContain('No quotes match “zz-no-such-quote-zz”');
    expect(stat('Showing')).toBe('0');

    buttons('Clear search')[0].click();
    await fixture.whenStable();
    expect(searchInput().value).toBe('');
    expect(cards()).toHaveLength(loaded.length);
    console.log('[verify] search: author', JSON.stringify(author), '->', byAuthor.length, '| fragment', JSON.stringify(fragment), '->', cards().length === loaded.length ? 'cleared' : '');
  });

  it('filters: Most liked sorts the real like counts; Random shows one loaded quote and "Show another" changes it', async () => {
    await createReady();
    const loaded = store.quotes();

    filterRadio('Most liked').click();
    await fixture.whenStable();
    const shownCounts = cards().map((card) => parseInt(card.querySelector('.quote-card__likes')!.textContent!, 10));
    expect(shownCounts).toEqual(loaded.map((q) => q.likeCount).sort((a, b) => b - a));
    expect(filterRadio('Most liked').checked).toBe(true);

    filterRadio('Random quote').click();
    await fixture.whenStable();
    expect(cards()).toHaveLength(1);
    const first = store.filteredQuotes()[0];
    expect(loaded.some((q) => q.id === first.id)).toBe(true);
    expect(cardTexts()[0]).toBe(first.text);
    expect(stat('Showing')).toBe('1');

    buttons('Show another')[0].click();
    await fixture.whenStable();
    expect(cards()).toHaveLength(1);
    const second = store.filteredQuotes()[0];
    expect(second.id).not.toBe(first.id);
    expect(loaded.some((q) => q.id === second.id)).toBe(true);
    expect(cardTexts()[0]).toBe(second.text);

    filterRadio('All quotes').click();
    await fixture.whenStable();
    expect(cards()).toHaveLength(loaded.length);
    expect(buttons('Show another')).toHaveLength(0);
    console.log('[verify] most liked order:', shownCounts.slice(0, 5), '| random ids', first.id, '->', second.id);
  });

  it('pagination: Previous disabled on page 1; Next loads the real page 2; Previous returns; Next disabled on the last page', async () => {
    await createReady();
    const page1 = await apiPage(1);
    const totalPages = Math.ceil(page1.totalCount / DEFAULT_PAGE_SIZE);

    expect(pageStatus()).toBe(`Page 1 of ${totalPages}`);
    expect(previousButton().disabled).toBe(true);
    expect(previousButton().getAttribute('aria-label')).toBe('Previous page');
    expect(nextButton().disabled).toBe(false);

    nextButton().click();
    await waitFor(() => store.status() === 'ready' && store.page() === 2, 'page 2');
    const page2 = await apiPage(2);
    expect(cardTexts()).toEqual(page2.items.map((q) => q.text));
    expect(pageStatus()).toBe(`Page 2 of ${totalPages}`);
    expect(previousButton().disabled).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('#results-heading')); // focus back at the top of the list

    previousButton().click();
    await waitFor(() => store.status() === 'ready' && store.page() === 1, 'back to page 1');
    expect(cardTexts()).toEqual(page1.items.map((q) => q.text));

    store.goToPage(totalPages);
    await waitFor(() => store.status() === 'ready' && store.page() === totalPages, 'last page');
    const last = await apiPage(totalPages);
    expect(cards()).toHaveLength(last.items.length);
    expect(nextButton().disabled).toBe(true);
    expect(pageStatus()).toBe(`Page ${totalPages} of ${totalPages}`);
    console.log('[verify] pagination: pages', totalPages, '| last page items', last.items.length);
  });

  it('detail modal: closed first; "View details" opens it with the real GET /api/quotes/{id}; a quick second pick wins; Close and Escape close it', async () => {
    await createReady();
    const detail = TestBed.inject(QuoteDetailStore);
    const panel = () => el.querySelector<HTMLDialogElement>('dialog.quote-detail-dialog')!;
    const detailsButtons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('button.quote-card__details'));

    expect(panel().open).toBe(false);

    const loaded = store.quotes();
    const first = loaded[0];
    const last = loaded[loaded.length - 1];

    // Two picks in a row, before the modal renders: the first request is still pending when the second starts.
    detailsButtons()[0].click();
    detailsButtons()[loaded.length - 1].click();
    fixture.detectChanges();
    expect(detail.selectedId()).toBe(last.id);
    expect(panel().open).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('#quote-detail-heading'));
    await waitFor(() => detail.status() === 'ready', 'detail loaded');

    const api = (await (await fetch(`${BACKEND}/api/quotes/${last.id}`)).json()) as QuoteResponse;
    expect(detail.quote()?.id).toBe(last.id);
    expect(panel().querySelector('.quote-detail__text')?.textContent).toContain(api.text);
    expect(panel().querySelector('.quote-detail__author')?.textContent).toContain(api.author);
    expect(panel().textContent).toContain(`#${api.id}`);
    if (first.text !== last.text) {
      expect(panel().querySelector('.quote-detail__text')?.textContent).not.toContain(first.text);
    }
    expect(cards()[loaded.length - 1].querySelector('.quote-card--selected')).not.toBeNull();
    expect(cards()[0].querySelector('.quote-card--selected')).toBeNull();

    // The list, search and pagination are untouched by the detail modal.
    expect(cards()).toHaveLength(loaded.length);
    expect(nextButton().disabled).toBe(false);

    Array.from(panel().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close')!.click();
    await fixture.whenStable();
    expect(detail.status()).toBe('idle');
    expect(panel().open).toBe(false);
    expect(el.querySelector('.quote-card--selected')).toBeNull();

    // Escape (the dialog's cancel event) closes it too.
    detailsButtons()[0].click();
    await waitFor(() => detail.status() === 'ready', 'detail loaded again');
    expect(panel().open).toBe(true);
    panel().dispatchEvent(new Event('cancel', { cancelable: true }));
    await fixture.whenStable();
    expect(detail.status()).toBe('idle');
    expect(panel().open).toBe(false);
    console.log('[verify] detail race: picked', first.id, 'then', last.id, '-> panel shows', api.id);
  });

  it('a page past the end: the real API returns no items -> empty state with "Go to the first page"', async () => {
    await createReady();

    store.goToPage(1_000_000);
    await waitFor(() => store.status() === 'empty', 'empty page');

    expect(text()).toContain('No quotes to show on this page.');
    expect(cards()).toHaveLength(0);
    expect(stat('Loaded on this page')).toBe('0');

    buttons('Go to the first page')[0].click();
    await waitFor(() => store.status() === 'ready' && store.page() === 1, 'first page');
    expect(cards().length).toBeGreaterThan(0);
  });

  it('signed in: welcome, Like/Unlike buttons; a click updates the card from the real server values', async (ctx) => {
    if (!haveCredentials) ctx.skip();
    const auth = TestBed.inject(AuthService);
    const likesApi = TestBed.inject(QuoteLikesApiService);
    await auth.login(EMAIL, PASSWORD);
    await createReady();

    expect(el.querySelector('.hero__welcome')?.textContent).toContain('Welcome back');
    expect(el.querySelector('.hero__welcome')?.textContent).toContain(auth.displayName()!);
    expect(el.querySelectorAll('a.quote-card__login')).toHaveLength(0);

    const index = store.quotes().length - 1;
    const quote = store.quotes()[index];
    const card = cards()[index];
    const button = card.querySelector<HTMLButtonElement>('button.quote-card__like')!;
    expect(button.textContent?.trim()).toBe(quote.isLikedByCurrentUser ? 'Unlike' : 'Like');
    expect(button.getAttribute('aria-label')).toBe(`${button.textContent?.trim()} quote by ${quote.author}`);

    try {
      button.click();
      fixture.detectChanges(); // synchronous render: whenStable() would wait for the request to finish
      expect(button.disabled).toBe(true); // pending while the real request runs
      expect(button.textContent?.trim()).toBe(quote.isLikedByCurrentUser ? 'Unliking…' : 'Liking…');
      await waitFor(() => store.likePendingIds().size === 0, 'like finished');

      const server = await firstValueFrom(likesApi.likeStatus(quote.id));
      const expectedLabel = server.likeCount === 1 ? '1 like' : `${server.likeCount} likes`;
      expect(card.querySelector('.quote-card__likes')?.textContent?.trim()).toBe(expectedLabel);
      expect(button.textContent?.trim()).toBe(server.isLikedByCurrentUser ? 'Unlike' : 'Like');
      expect(server.isLikedByCurrentUser).toBe(!quote.isLikedByCurrentUser);
      expect(card.querySelector('.quote-card__feedback')?.getAttribute('role')).toBe('status');
      // The page's like total follows the server's new count.
      expect(stat('Likes on this page')).toBe(String(store.quotes().reduce((sum, q) => sum + q.likeCount, 0)));
      console.log('[verify] dashboard click: quote', quote.id, 'likes', quote.likeCount, '->', server.likeCount, '| card shows', expectedLabel);
    } finally {
      // Restore the test user's original like state on the server.
      const now = await firstValueFrom(likesApi.likeStatus(quote.id));
      if (now.isLikedByCurrentUser !== quote.isLikedByCurrentUser) {
        await firstValueFrom(quote.isLikedByCurrentUser ? likesApi.like(quote.id) : likesApi.unlike(quote.id));
      }
      await auth.logout();
    }
  });
});
