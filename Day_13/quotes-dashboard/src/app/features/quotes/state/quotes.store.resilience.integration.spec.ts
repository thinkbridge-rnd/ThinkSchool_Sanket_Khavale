/**
 * Resilience checks for QuotesStore, against the REAL QuotesApi.
 *
 * No mock data. Test-only interceptors change only *where* or *when* a real
 * response is delivered:
 *  - `routeTo` sends `/api/...` to a configurable origin (real backend, a dead
 *    port, or a dev server whose proxy points at a dead port).
 *  - `holdPage2` delays delivery of the real page-2 response to simulate a
 *    slow network, and records whether that subscription completed or was cancelled.
 */
import {
  HttpEventType,
  HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Observable, delay, tap } from 'rxjs';

import { QuotePageResponse } from '../../../core/models/quote.models';
import { QuotesStore } from './quotes.store';

const BACKEND = 'http://localhost:5029';
/** Nothing listens here: the request fails at the network level (status 0). */
const DEAD_PORT = 'http://localhost:59999';
/**
 * Optional: an `ng serve --port 4201` whose proxy targets a dead port, to get
 * the exact response the browser sees through the dev proxy when QuotesApi is down.
 */
const DEAD_PROXY = 'http://localhost:4201';

const PAGE2_HOLD_MS = 800;

let target = BACKEND;
let events: string[] = [];

const routeTo: HttpInterceptorFn = (req, next) =>
  next(req.url.startsWith('/api/') ? req.clone({ url: target + req.url }) : req);

const holdPage2: HttpInterceptorFn = (req, next) => {
  const page = req.params.get('page');
  if (page !== '2') {
    return next(req);
  }

  return new Observable((subscriber) => {
    let finished = false;
    events.push('p2: subscribed');

    const inner = next(req)
      .pipe(
        tap((event) => {
          if (event.type === HttpEventType.Response) events.push('p2: backend answered');
        }),
        delay(PAGE2_HOLD_MS), // the real response arrives "late"
      )
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.Response) events.push('p2: delivered to store');
          subscriber.next(event);
        },
        error: (error) => {
          finished = true;
          subscriber.error(error);
        },
        complete: () => {
          finished = true;
          subscriber.complete();
        },
      });

    return () => {
      if (!finished) events.push('p2: CANCELLED (unsubscribed before delivery)');
      inner.unsubscribe();
    };
  });
};

async function isUp(url: string): Promise<boolean> {
  try {
    return (await fetch(url)).status > 0;
  } catch {
    return false;
  }
}

async function waitMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Flush effects, then wait for the real HTTP request to finish. */
async function settle(store: QuotesStore): Promise<void> {
  TestBed.tick();
  for (let i = 0; i < 400 && store.loading(); i++) {
    await waitMs(25);
  }
  expect(store.loading()).toBe(false);
}

let backendUp = false;

beforeAll(async () => {
  backendUp = await isUp(`${BACKEND}/health`);
});

function createStore(): QuotesStore {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(withFetch(), withInterceptors([holdPage2, routeTo]))],
  });
  return TestBed.inject(QuotesStore);
}

beforeEach((ctx) => {
  if (!backendUp) ctx.skip();
  target = BACKEND;
  events = [];
});

describe('QuotesStore stale-response race (real backend)', () => {
  it('cancels the page-2 subscription and a late page-2 response cannot overwrite page 3', async () => {
    const store = createStore();
    await settle(store); // page 1

    store.nextPage();
    TestBed.tick(); // effect run #2 -> page 2 request
    // Wait for the real answer, however busy the backend is; its delivery is then held for 800 ms.
    await vi.waitFor(() => expect(events).toContain('p2: backend answered'), { timeout: 5_000 });
    expect(store.status()).toBe('loading');

    store.nextPage(); // page 3 while page 2's response is still held
    await settle(store); // effect run #3: onCleanup cancels page 2, page 3 loads

    // Wait well past the moment page 2 would have been delivered.
    await waitMs(PAGE2_HOLD_MS + 400);

    const direct = (await (
      await fetch(`${BACKEND}/api/quotes?page=3&size=${store.pageSize()}`)
    ).json()) as QuotePageResponse;

    console.log('[verify] race event log:', events);
    console.log('[verify] store page:', store.page(), 'first ids:', store.quotes().slice(0, 3).map((q) => q.id));
    console.log('[verify] direct page 3 first ids:', direct.items.slice(0, 3).map((q) => q.id));

    expect(events).toEqual([
      'p2: subscribed',
      'p2: backend answered',
      'p2: CANCELLED (unsubscribed before delivery)',
    ]);
    expect(events).not.toContain('p2: delivered to store');
    expect(store.page()).toBe(3);
    expect(store.status()).toBe('ready');
    expect(store.quotes().map((q) => q.id)).toEqual(direct.items.map((q) => q.id));
  }, 15_000);
});

describe('QuotesStore with the backend unavailable', () => {
  it('network failure: loading ends, a useful error is exposed, retry recovers', async () => {
    target = DEAD_PORT;
    const store = createStore();
    await settle(store);

    console.log('[verify] dead port -> status:', store.status(), '| error:', store.error());
    expect(store.loading()).toBe(false);
    expect(store.status()).toBe('error');
    expect(store.error()).toBe(
      'Cannot reach the server. Check your connection and that the Quotes API is running.',
    );
    expect(store.quotes()).toEqual([]);

    target = BACKEND; // backend "comes back"
    store.reload();
    await settle(store);

    console.log('[verify] after retry -> status:', store.status(), '| loaded:', store.loadedCount());
    expect(store.status()).toBe('ready');
    expect(store.error()).toBeNull();
    expect(store.loadedCount()).toBeGreaterThan(0);
  });

  it('dev proxy with backend down: loading ends, a useful error is exposed, retry recovers', async (ctx) => {
    if (!(await isUp(`${DEAD_PROXY}/`))) ctx.skip(); // only when the dead-proxy dev server is running

    target = DEAD_PROXY;
    const store = createStore();
    await settle(store);

    console.log('[verify] dead proxy -> status:', store.status(), '| error:', store.error());
    expect(store.loading()).toBe(false);
    expect(store.status()).toBe('error');
    expect(store.error()).toMatch(/^The Quotes API is unavailable or failed \(HTTP 5\d\d\)\.$/);

    target = BACKEND;
    store.reload();
    await settle(store);

    console.log('[verify] after retry -> status:', store.status(), '| loaded:', store.loadedCount());
    expect(store.status()).toBe('ready');
    expect(store.error()).toBeNull();
  });
});

describe('QuotesStore random filter data source (real backend)', () => {
  it('picks only from the loaded page, narrowed by the current search', async () => {
    const store = createStore();
    await settle(store);

    // No search: every pick is one of the quotes on the loaded page.
    const pageIds = new Set(store.quotes().map((q) => q.id));
    const picksNoSearch = new Set<number>();
    store.setFilter('random');
    for (let i = 0; i < 50; i++) {
      store.pickRandomQuote();
      const picked = store.filteredQuotes();
      expect(picked.length).toBe(1);
      expect(pageIds.has(picked[0].id)).toBe(true);
      picksNoSearch.add(picked[0].id);
    }

    // With a search: every pick is one of the search matches on the loaded page.
    const author = store.quotes()[0].author;
    store.setSearchQuery(author);
    const matchIds = new Set(store.searchedQuotes().map((q) => q.id));
    const picksSearch = new Set<number>();
    for (let i = 0; i < 50; i++) {
      store.pickRandomQuote();
      picksSearch.add(store.filteredQuotes()[0].id);
    }
    expect([...picksSearch].every((id) => matchIds.has(id))).toBe(true);

    console.log('[verify] random: page ids', pageIds.size, '| distinct picks (no search, 50 tries)', picksNoSearch.size);
    console.log(`[verify] random: "${author}" matches`, [...matchIds], '| picks', [...picksSearch]);

    // Changed in Phase 8 (Phase 4 documented the opposite): when a search hides the
    // random quote, the store picks again from the matches, so Random mode never
    // shows "no matches" while matching quotes are loaded.
    store.setSearchQuery('zz-no-such-quote-zz');
    expect(store.displayedCount()).toBe(0); // nothing matches: nothing to pick
    store.setSearchQuery('');
    expect(store.displayedCount()).toBe(1); // matches again: a quote from the page is picked
    expect(pageIds.has(store.filteredQuotes()[0].id)).toBe(true);
  });
});
