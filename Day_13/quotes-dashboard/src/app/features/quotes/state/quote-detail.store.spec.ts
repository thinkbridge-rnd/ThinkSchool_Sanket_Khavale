/**
 * QuoteDetailStore: detail loading, error, not-found and the stale-response race.
 *
 * Part 1 uses HttpTestingController so the ORDER of responses can be chosen;
 * a real backend cannot be told to answer a slow request after a fast one.
 * The quote bodies flushed there are test inputs shaped like QuoteResponse,
 * not backend data, and prove nothing about the API.
 *
 * Part 2 runs against the REAL QuotesApi (SKIPPED when it is not reachable):
 * GET /api/quotes/{id} must return exactly the quote the list returned, and an
 * unknown id must give the 'not-found' state.
 */
import {
  HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { QuotePageResponse, QuoteResponse } from '../../../core/models/quote.models';
import { QuoteDetailStore } from './quote-detail.store';

const inputQuote = (id: number): QuoteResponse => ({
  id,
  author: `Test input author ${id}`,
  text: `Test input text ${id}`,
  likeCount: id,
  isLikedByCurrentUser: false,
});

describe('QuoteDetailStore (controlled HTTP timing)', () => {
  let store: QuoteDetailStore;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    store = TestBed.inject(QuoteDetailStore);
    http = TestBed.inject(HttpTestingController);
    TestBed.tick();
  });

  afterEach(() => http.verify());

  it('starts idle and sends nothing until a quote is selected', () => {
    expect(store.status()).toBe('idle');
    expect(store.selectedId()).toBeNull();
    expect(store.quote()).toBeNull();
    http.expectNone(() => true);
  });

  it('select: loading at once, then ready with the typed GET /api/quotes/{id} response', () => {
    store.select(7);
    expect(store.status()).toBe('loading');
    TestBed.tick();

    const req = http.expectOne('/api/quotes/7');
    expect(req.request.method).toBe('GET');
    expect(store.status()).toBe('loading');
    req.flush(inputQuote(7));

    expect(store.status()).toBe('ready');
    expect(store.quote()).toEqual(inputQuote(7));
    expect(store.error()).toBeNull();
  });

  it('HTTP 200 with a null response does not remain stuck in loading', () => {
    store.select(42);
    TestBed.tick();
    const req = http.expectOne('/api/quotes/42');
    req.flush(null);

    expect(store.status()).toBe('error');
    expect(store.quote()).toBeNull();
    expect(store.error()).toBeTruthy();
  });
  it('404 -> not-found (no error message, no quote)', () => {
    store.select(999);
    TestBed.tick();
    http.expectOne('/api/quotes/999').flush(null, { status: 404, statusText: 'Not Found' });

    expect(store.status()).toBe('not-found');
    expect(store.quote()).toBeNull();
    expect(store.error()).toBeNull();
  });

  it('server/network error -> error with the shared API message; reload() recovers', () => {
    store.select(3);
    TestBed.tick();
    http.expectOne('/api/quotes/3').flush(null, { status: 500, statusText: 'Server Error' });
    expect(store.status()).toBe('error');
    expect(store.error()).toBe('The Quotes API is unavailable or failed (HTTP 500).');

    store.reload();
    TestBed.tick();
    expect(store.status()).toBe('loading');
    http.expectOne('/api/quotes/3').error(new ProgressEvent('error'));
    expect(store.error()).toContain('Cannot reach the server');

    store.reload();
    TestBed.tick();
    http.expectOne('/api/quotes/3').flush(inputQuote(3));
    expect(store.status()).toBe('ready');
    expect(store.quote()?.id).toBe(3);
  });

  it('race: the pending request for the old selection is cancelled when the new one starts', () => {
    store.select(1);
    TestBed.tick();
    const first = http.expectOne('/api/quotes/1');

    store.select(2);
    TestBed.tick();
    expect(first.cancelled).toBe(true);

    http.expectOne('/api/quotes/2').flush(inputQuote(2));
    expect(store.selectedId()).toBe(2);
    expect(store.quote()?.id).toBe(2);
    expect(store.status()).toBe('ready');
  });

  it('race: an old response arriving before the effect re-runs is ignored', () => {
    store.select(1);
    TestBed.tick();
    const first = http.expectOne('/api/quotes/1');

    // New selection, effect not flushed yet: request 1 is still subscribed.
    store.select(2);
    expect(first.cancelled).toBe(false);
    first.flush(inputQuote(1));
    expect(store.quote()).toBeNull(); // quote 1 did NOT land under selection 2
    expect(store.status()).toBe('loading');

    TestBed.tick();
    http.expectOne('/api/quotes/2').flush(inputQuote(2));
    expect(store.quote()?.id).toBe(2);
  });

  it('race: an old error cannot replace the new selection either', () => {
    store.select(1);
    TestBed.tick();
    const first = http.expectOne('/api/quotes/1');

    store.select(2);
    first.flush(null, { status: 404, statusText: 'Not Found' });
    expect(store.status()).toBe('loading');

    TestBed.tick();
    http.expectOne('/api/quotes/2').flush(inputQuote(2));
    expect(store.status()).toBe('ready');
  });

  it('clearSelection cancels the pending request and returns to idle', () => {
    store.select(5);
    TestBed.tick();
    const req = http.expectOne('/api/quotes/5');

    store.clearSelection();
    expect(store.status()).toBe('idle');
    TestBed.tick();
    expect(req.cancelled).toBe(true);
    expect(store.quote()).toBeNull();
  });

  it('selecting the quote already shown, or an invalid id, sends nothing', () => {
    store.select(4);
    TestBed.tick();
    http.expectOne('/api/quotes/4').flush(inputQuote(4));

    store.select(4);
    store.select(0);
    store.select(1.5);
    TestBed.tick();
    http.expectNone('/api/quotes/4');
    expect(store.quote()?.id).toBe(4);
  });
});

const BACKEND = 'http://localhost:5029';
const toRealBackend: HttpInterceptorFn = (req, next) =>
  next(req.url.startsWith('/api/') ? req.clone({ url: BACKEND + req.url }) : req);

let backendUp = false;

describe('QuoteDetailStore (integration, real backend)', () => {
  let store: QuoteDetailStore;

  async function settle(): Promise<void> {
    TestBed.tick();
    for (let i = 0; i < 400 && store.status() === 'loading'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(store.status()).not.toBe('loading');
  }

  beforeAll(async () => {
    try {
      backendUp = (await fetch(`${BACKEND}/health`)).ok;
    } catch {
      backendUp = false;
    }
  });

  beforeEach((ctx) => {
    if (!backendUp) ctx.skip();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch(), withInterceptors([toRealBackend]))],
    });
    store = TestBed.inject(QuoteDetailStore);
  });

  it('GET /api/quotes/{id} returns the same quote the list returned', async () => {
    const page = (await (
      await fetch(`${BACKEND}/api/quotes?page=1&size=20`)
    ).json()) as QuotePageResponse;
    const listed = page.items[page.items.length - 1];

    store.select(listed.id);
    await settle();

    expect(store.status()).toBe('ready');
    const detail = store.quote()!;
    expect(Object.keys(detail).sort()).toEqual([
      'author',
      'id',
      'isLikedByCurrentUser',
      'likeCount',
      'text',
    ]);
    expect({ id: detail.id, author: detail.author, text: detail.text }).toEqual({
      id: listed.id,
      author: listed.author,
      text: listed.text,
    });
    console.log('[verify] detail', detail.id, JSON.stringify(detail.author));
  });

  it('an id that does not exist -> not-found', async () => {
    store.select(2_000_000_000);
    await settle();
    expect(store.status()).toBe('not-found');
    expect(store.quote()).toBeNull();
  });
});
