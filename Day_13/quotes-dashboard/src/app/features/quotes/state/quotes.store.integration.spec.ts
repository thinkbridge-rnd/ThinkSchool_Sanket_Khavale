/**
 * Integration tests for QuotesStore against the REAL running QuotesApi.
 *
 * No mock data: every quote asserted on comes from GET /api/quotes.
 * Unit tests have no dev-server proxy, so a test-only interceptor rewrites
 * the relative `/api/...` URL to the backend's launchSettings URL.
 * If the backend is not reachable, every test is reported as SKIPPED (never passed).
 */
import { HttpInterceptorFn, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';

import { QuoteResponse } from '../../../core/models/quote.models';
import { QuotesStore } from './quotes.store';

const BACKEND = 'http://localhost:5029';

const toRealBackend: HttpInterceptorFn = (req, next) =>
  next(req.url.startsWith('/api/') ? req.clone({ url: BACKEND + req.url }) : req);

let backendUp = false;

/** Flush effects, then wait for the real HTTP request to finish. */
async function settle(store: QuotesStore): Promise<void> {
  TestBed.tick();
  for (let i = 0; i < 400 && store.loading(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  expect(store.loading()).toBe(false);
}

describe('QuotesStore (integration, real backend)', () => {
  let store: QuotesStore;

  beforeAll(async () => {
    try {
      backendUp = (await fetch(`${BACKEND}/health`)).ok;
    } catch {
      backendUp = false;
    }
  });

  beforeEach(async (ctx) => {
    if (!backendUp) ctx.skip();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch(), withInterceptors([toRealBackend]))],
    });
    store = TestBed.inject(QuotesStore);
    expect(store.status()).toBe('idle');
    await settle(store);
  });

  it('loads page 1 from the real API and keeps the three counts distinct', () => {
    expect(store.status()).toBe('ready');
    expect(store.page()).toBe(1);
    expect(store.totalCount()).toBeGreaterThan(0);
    expect(store.loadedCount()).toBeGreaterThan(0);
    expect(store.loadedCount()).toBeLessThanOrEqual(store.pageSize());
    expect(store.displayedCount()).toBe(store.loadedCount());
    expect(store.totalLikesOnPage()).toBe(
      store.quotes().reduce((sum, q) => sum + q.likeCount, 0),
    );

    const q = store.quotes()[0];
    expect(Object.keys(q).sort()).toEqual(
      ['author', 'id', 'isLikedByCurrentUser', 'likeCount', 'text'],
    );

    console.log('[verify] page 1:', {
      totalCount: store.totalCount(),
      loadedCount: store.loadedCount(),
      displayedCount: store.displayedCount(),
      totalLikesOnPage: store.totalLikesOnPage(),
      mostLiked: store.mostLikedQuote(),
      totalPages: store.totalPages(),
    });
  });

  it('search signal drives filteredQuotes (author, text, no match)', () => {
    const loaded = store.quotes();

    // Author: take a real author from the response and search it in upper case.
    const author = loaded[0].author;
    store.setSearchQuery(`  ${author.toUpperCase()}  `);
    const byAuthor = store.filteredQuotes();
    expect(byAuthor.length).toBeGreaterThan(0);
    expect(byAuthor.every((q) => matches(q, author))).toBe(true);
    console.log(`[verify] search author "${author}": ${store.loadedCount()} -> ${store.displayedCount()}`);

    // Text: a real fragment that does not appear in that quote's author name.
    const target = loaded[loaded.length - 1];
    const fragment = target.text.slice(0, 12);
    store.setSearchQuery(fragment);
    expect(store.filteredQuotes().some((q) => q.id === target.id)).toBe(true);
    expect(store.filteredQuotes().every((q) => matches(q, fragment))).toBe(true);
    console.log(`[verify] search text "${fragment}": ${store.loadedCount()} -> ${store.displayedCount()}`);

    // No match.
    store.setSearchQuery('zz-no-such-quote-zz');
    expect(store.displayedCount()).toBe(0);
    expect(store.hasNoMatches()).toBe(true);
    expect(store.status()).toBe('ready'); // the page still has data; only the search is empty
    console.log(`[verify] search no match: ${store.loadedCount()} -> ${store.displayedCount()}`);

    store.clearSearch();
    expect(store.displayedCount()).toBe(store.loadedCount());
  });

  it('filter signal drives filteredQuotes (most-liked, random, all)', () => {
    store.setFilter('most-liked');
    const sorted = store.filteredQuotes();
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i - 1].likeCount).toBeGreaterThanOrEqual(sorted[i].likeCount);
    }
    if (store.mostLikedQuote()) {
      expect(sorted[0].likeCount).toBe(store.mostLikedQuote()!.likeCount);
    }
    console.log('[verify] most-liked top 3 likeCounts:', sorted.slice(0, 3).map((q) => q.likeCount));

    store.setFilter('random');
    expect(store.displayedCount()).toBe(1);
    const picked = store.filteredQuotes()[0];
    expect(store.quotes().some((q) => q.id === picked.id)).toBe(true);
    console.log('[verify] random picked id:', picked.id);

    store.setFilter('all');
    expect(store.displayedCount()).toBe(store.loadedCount());
  });

  it('random: "show another" changes the quote, and a search keeps the random quote inside the matches', () => {
    store.setFilter('random');
    const seen = new Set<number>();
    for (let i = 0; i < 10; i++) {
      const before = store.filteredQuotes()[0].id;
      store.pickRandomQuote();
      const after = store.filteredQuotes()[0].id;
      expect(after).not.toBe(before);
      expect(store.quotes().some((q) => q.id === after)).toBe(true);
      seen.add(after);
    }

    // Search for an author on the page that is NOT the random quote's author.
    const shown = store.filteredQuotes()[0];
    const other = store.quotes().find((q) => q.author !== shown.author);
    if (!other) return; // every loaded quote has the same author: nothing to exclude
    store.setSearchQuery(other.author);

    expect(store.hasNoMatches()).toBe(false);
    expect(store.displayedCount()).toBe(1);
    expect(store.filteredQuotes()[0].author).toBe(other.author);

    store.setSearchQuery('zz-no-such-quote-zz');
    expect(store.hasNoMatches()).toBe(true);
    store.clearSearch();
    expect(store.displayedCount()).toBe(1); // a quote is picked again once matches exist
    console.log('[verify] random: distinct ids over 10 picks', seen.size, '| search kept random inside matches');
  });

  it('page signal triggers a new fetch; rapid page changes end on the latest page', async () => {
    const firstIdOnPage1 = store.quotes()[0].id;

    store.nextPage();
    TestBed.tick(); // starts page 2 request
    // Regression check: pagination must survive the loading state.
    expect(store.status()).toBe('loading');
    expect(store.totalPages()).toBeGreaterThan(0);
    expect(store.hasNextPage()).toBe(true);
    store.nextPage(); // page 2 request is still in flight
    await settle(store); // effect re-runs: onCleanup unsubscribes page 2, page 3 loads

    expect(store.page()).toBe(3);
    expect(store.status()).toBe('ready');
    expect(store.quotes()[0].id).not.toBe(firstIdOnPage1);
    expect(store.hasPreviousPage()).toBe(true);
    console.log('[verify] page 3 first id:', store.quotes()[0].id);
  });

  it('a page past the end is reported as empty, not as an error', async () => {
    store.goToPage(store.totalPages() + 1);
    await settle(store);

    expect(store.status()).toBe('empty');
    expect(store.loadedCount()).toBe(0);
    expect(store.totalCount()).toBeGreaterThan(0); // the server still has quotes
    expect(store.hasNextPage()).toBe(false);
    expect(store.mostLikedQuote()).toBeNull();
    console.log('[verify] past-end page:', store.page(), 'status:', store.status());
  });

  it('a real backend validation error is surfaced through error()', async () => {
    store.setPageSize(0); // backend accepts 1..100
    await settle(store);

    expect(store.status()).toBe('error');
    expect(store.error()).toBe('Size must be between 1 and 100.');
    expect(store.quotes()).toEqual([]);
    console.log('[verify] size=0 error:', store.error());
  });
});

function matches(quote: QuoteResponse, query: string): boolean {
  const q = query.trim().toLowerCase();
  return quote.author.toLowerCase().includes(q) || quote.text.toLowerCase().includes(q);
}
