/** CollectionStore with controlled HTTP. The answers are test inputs, not backend data. */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../core/layout/toast/toast.service';
import { QuoteResponse } from '../../../core/models/quote.models';
import { CollectionOperationLock } from './collection-operation-lock';
import { CollectionSnapshotStorage } from './collection-snapshot.storage';
import { CollectionStore } from './collection.store';

const quote = (id: number): QuoteResponse => ({
  id,
  author: `Author ${id}`,
  text: `Text ${id}`,
  likeCount: 0,
  isLikedByCurrentUser: false,
});
const collection = (...quoteIds: number[]) => ({
  id: 10,
  name: 'Mine',
  ownerId: 1,
  items: quoteIds.map((quoteId) => ({ quoteId, addedAt: '2026-01-01T00:00:00Z' })),
});

describe('CollectionStore', () => {
  const userId = signal<number | null>(1);
  let http: HttpTestingController;
  let store: CollectionStore;
  let lock: CollectionOperationLock;

  const ids = () => store.items().map((item) => item.quoteId);
  const saved = () => TestBed.inject(CollectionSnapshotStorage).read(1);
  const switchUser = (id: number | null) => {
    userId.set(id);
    TestBed.tick();
  };
  function startWith(...quoteIds: number[]): void {
    store.create('Mine');
    http.expectOne('/api/collections').flush(collection());
    if (quoteIds.length > 0) {
      store.addQuote(quote(quoteIds[0]));
      http.expectOne('/api/collections/10/items').flush(collection(...quoteIds));
    }
  }

  beforeEach(() => {
    sessionStorage.clear();
    userId.set(1);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId, sessionEnd: signal(null) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(CollectionStore);
    lock = TestBed.inject(CollectionOperationLock);
    TestBed.tick();
  });

  afterEach(() => {
    http.verify();
    sessionStorage.clear();
  });

  it('create: shows and saves the server’s answer', () => {
    store.create('Mine');
    expect(store.operation()).toBe('create');
    expect(store.collection()).toBeNull();
    http.expectOne('/api/collections').flush(collection());
    expect(store.collection()?.name).toBe('Mine');
    expect(store.operation()).toBeNull();
    expect(saved()?.collection.id).toBe(10);
    expect(TestBed.inject(ToastService).toasts()[0].text).toContain('Mine');
  });

  it('create: a double call sends one request; an error is reported and can be retried', () => {
    store.create('Mine');
    store.create('Mine');
    http
      .expectOne('/api/collections')
      .flush({ detail: 'Name is wrong.' }, { status: 400, statusText: 'Bad Request' });
    expect(store.failure()).toEqual({
      operation: 'create',
      quoteId: null,
      message: 'Name is wrong.',
    });
    expect(store.operation()).toBeNull();
    store.create('Mine');
    expect(store.failure()).toBeNull();
    http.expectOne('/api/collections').flush(collection());
  });

  it('add: takes the server’s collection and remembers the quote’s text', () => {
    startWith();
    store.addQuote(quote(5));
    expect(store.pendingQuoteId()).toBe(5);
    expect(ids()).toEqual([]);
    http.expectOne('/api/collections/10/items').flush(collection(3, 5)); // 3: added elsewhere
    expect(store.items()).toEqual([
      { quoteId: 3, quote: null },
      { quoteId: 5, quote: { author: 'Author 5', text: 'Text 5' } },
    ]);
    expect(saved()?.quotes[5].text).toBe('Text 5');
    expect(store.pendingQuoteId()).toBeNull();
  });

  it('add: sends nothing for a quote already there, or while another add runs', () => {
    startWith(5);
    store.addQuote(quote(5));
    store.addQuote(quote(6));
    store.addQuote(quote(7));
    const call = http.expectOne('/api/collections/10/items');
    expect(call.request.body).toEqual({ quoteId: 6 });
    call.flush(collection(5, 6));
  });

  it('add: the server’s refusal of a duplicate is shown for that quote', () => {
    startWith(5);
    store.addQuote(quote(6));
    http
      .expectOne('/api/collections/10/items')
      .flush(
        { detail: 'Quote already exists in the collection.' },
        { status: 400, statusText: 'Bad Request' },
      );
    expect(store.failure()).toEqual({
      operation: 'add',
      quoteId: 6,
      message: 'Quote already exists in the collection.',
    });
    expect(ids()).toEqual([5]);
  });

  it('add: stops at 50 quotes without a request', () => {
    startWith(...Array.from({ length: 50 }, (_, index) => index + 1));
    expect(store.isFull()).toBe(true);
    store.addQuote(quote(51));
  });

  it('remove: the quote disappears only after the 204', () => {
    startWith(5, 6);
    store.removeQuote(5);
    expect(ids()).toEqual([5, 6]);
    const call = http.expectOne('/api/collections/10/items/5');
    expect(call.request.method).toBe('DELETE');
    call.flush(null, { status: 204, statusText: 'No Content' });
    expect(ids()).toEqual([6]);
    expect(saved()?.collection.items.map((item) => item.quoteId)).toEqual([6]);
    expect(saved()?.quotes[5]).toBeUndefined();
  });

  it.each([400, 401, 403, 404, 500])('remove: HTTP %i changes nothing locally', (status) => {
    startWith(5);
    store.removeQuote(5);
    http.expectOne('/api/collections/10/items/5').flush(null, { status, statusText: 'Error' });
    expect(ids()).toEqual([5]);
    expect(saved()?.collection.items).toHaveLength(1);
    expect(store.failure()?.quoteId).toBe(5);
    expect(store.operation()).toBeNull();
  });

  it('remove: ignores a quote that is not in the collection', () => {
    startWith(5);
    store.removeQuote(99);
  });

  it('while an export holds the shared lock, nothing can be added or removed', () => {
    startWith(5);
    const token = lock.acquire('export');
    store.addQuote(quote(6));
    store.removeQuote(5);
    http.expectNone(() => true);
    lock.release(token);
    store.removeQuote(5);
    http.expectOne('/api/collections/10/items/5').flush(null);
  });

  it('user change during a request: it is cancelled, and the new user starts clean', () => {
    startWith(5);
    store.removeQuote(5);
    const call = http.expectOne('/api/collections/10/items/5');
    switchUser(2);
    expect(call.cancelled).toBe(true);
    expect(store.collection()).toBeNull();
    expect(store.operation()).toBeNull();
    expect(store.pendingQuoteId()).toBeNull();
    switchUser(1);
    expect(ids()).toEqual([5]); // from user 1's snapshot
  });

  it('an answer that arrives before the cancellation is ignored', () => {
    startWith(5);
    store.addQuote(quote(6));
    const call = http.expectOne('/api/collections/10/items');
    userId.set(2); // effects have not run yet
    call.flush(collection(5, 6));
    expect(store.collection()).toBeNull();
    expect(TestBed.inject(CollectionSnapshotStorage).read(2)).toBeNull();
    expect(saved()?.collection.items).toHaveLength(1);
  });

  it('without a usable user id nothing is sent', () => {
    switchUser(null);
    store.create('Mine');
  });

  it('forget: empties the page and the snapshot', () => {
    startWith(5);
    store.forget();
    expect(store.collection()).toBeNull();
    expect(saved()).toBeNull();
  });
});
