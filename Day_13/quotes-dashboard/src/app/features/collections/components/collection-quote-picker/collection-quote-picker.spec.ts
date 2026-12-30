import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { CollectionQuotePicker } from './collection-quote-picker';

const quote = (id: number): QuoteResponse => ({
  id,
  author: `Author ${id}`,
  text: `Text ${id}`,
  likeCount: 0,
  isLikedByCurrentUser: false,
});

describe('CollectionQuotePicker', () => {
  let fixture: ComponentFixture<CollectionQuotePicker>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let added: number[];

  const buttons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.picker__add'));
  const request = (page: number, size = 10) =>
    http.expectOne(`/api/quotes?page=${page}&size=${size}`);
  async function flush(page: number, ids: number[], size = 10): Promise<void> {
    request(page, size).flush({ items: ids.map(quote), page, size, totalCount: 25 });
    await fixture.whenStable();
  }
  async function set(name: string, value: unknown): Promise<void> {
    fixture.componentRef.setInput(name, value);
    await fixture.whenStable();
  }
  async function click(selector: string): Promise<void> {
    el.querySelector<HTMLButtonElement>(selector)!.click();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CollectionQuotePicker);
    el = fixture.nativeElement as HTMLElement;
    added = [];
    fixture.componentInstance.add.subscribe(({ id }) => added.push(id));
    await set('addedIds', new Set([2]));
  });

  afterEach(() => http.verify());

  it('loads the first page; a quote already in the collection cannot be added', async () => {
    expect(el.textContent).toContain('Loading quotes…');
    await flush(1, [1, 2]);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Add', 'Added']);
    expect(buttons()[0].getAttribute('aria-label')).toBe('Add quote by Author 1');
    expect(buttons()[1].getAttribute('aria-disabled')).toBe('true');
    buttons().forEach((button) => button.click());
    expect(added).toEqual([1]);
  });

  it('locked: nothing can be added', async () => {
    await flush(1, [1]);
    await set('locked', true);
    buttons()[0].click();
    expect(added).toEqual([]);
    expect(buttons()[0].getAttribute('aria-disabled')).toBe('true');
  });

  it('shows which quote is being added, and an error next to its quote', async () => {
    await flush(1, [1, 3]);
    await set('pendingId', 3);
    expect(buttons().map((button) => button.textContent?.trim())).toEqual(['Add', 'Adding…']);
    await set('pendingId', null);
    await set('failedId', 3);
    await set('failureMessage', 'No.');
    const alerts = el.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].closest('li')?.textContent).toContain('Text 3');
  });

  it('pages: next, previous, and a page size change goes back to page 1', async () => {
    await flush(1, [1]);
    await click('.pagination__next');
    expect(el.querySelector('.pagination')).not.toBeNull(); // stays while loading
    await flush(2, [11]);
    expect(el.textContent).toContain('Text 11');
    await click('.pagination__previous');
    await flush(1, [1]);
    await click('.pagination__next');
    await flush(2, [11]);
    fixture.debugElement
      .query((node) => node.name === 'app-quote-pagination')
      .componentInstance.pageSizeChange.emit(20);
    await fixture.whenStable();
    await flush(1, [1], 20);
  });

  it('error: message and Retry', async () => {
    request(1).flush(null, { status: 500, statusText: 'Error' });
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('HTTP 500');
    await click('app-state-message button');
    await flush(1, [1]);
    expect(buttons()).toHaveLength(1);
  });

  it('destroyed while loading: the request is cancelled', () => {
    const pending = request(1);
    fixture.destroy();
    expect(pending.cancelled).toBe(true);
  });
});
