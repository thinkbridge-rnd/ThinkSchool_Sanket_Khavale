/** QuotePagination is presentational: page numbers here are test inputs. */
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuotePagination } from './quote-pagination';

describe('QuotePagination', () => {
  let fixture: ComponentFixture<QuotePagination>;
  let el: HTMLElement;
  let events: string[];

  const previous = () => el.querySelector<HTMLButtonElement>('.pagination__previous')!;
  const next = () => el.querySelector<HTMLButtonElement>('.pagination__next')!;
  const status = () => el.querySelector('.pagination__status')?.textContent?.replace(/\s+/g, ' ').trim();

  const sizeSelect = () => el.querySelector<HTMLElement>('#page-size')!;

  async function render(page: number, totalPages: number, pageSize = 20): Promise<void> {
    fixture.componentRef.setInput('page', page);
    fixture.componentRef.setInput('totalPages', totalPages);
    fixture.componentRef.setInput('hasPrevious', page > 1);
    fixture.componentRef.setInput('hasNext', page < totalPages);
    fixture.componentRef.setInput('pageSize', pageSize);
    await fixture.whenStable();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(QuotePagination);
    el = fixture.nativeElement as HTMLElement;
    events = [];
    fixture.componentInstance.previous.subscribe(() => events.push('previous'));
    fixture.componentInstance.next.subscribe(() => events.push('next'));
  });

  it('first page: "Page 1 of N", Previous disabled, Next enabled; labelled navigation', async () => {
    await render(1, 5);
    expect(el.querySelector('nav')?.getAttribute('aria-label')).toBe('Quote pages');
    expect(status()).toBe('Page 1 of 5');
    expect(previous().disabled).toBe(true);
    expect(next().disabled).toBe(false);
    expect(previous().getAttribute('aria-label')).toBe('Previous page');
    expect(next().getAttribute('aria-label')).toBe('Next page');
  });

  it('middle page: both enabled and emit', async () => {
    await render(3, 5);
    previous().click();
    next().click();
    expect(events).toEqual(['previous', 'next']);
  });

  it('last page: Next disabled; a single page disables both', async () => {
    await render(5, 5);
    expect(next().disabled).toBe(true);
    expect(previous().disabled).toBe(false);

    await render(1, 1);
    expect(previous().disabled).toBe(true);
    expect(next().disabled).toBe(true);
    expect(status()).toBe('Page 1 of 1');
  });

  it('page size: shows the current size; choosing another emits it, and nothing else', async () => {
    const sizes: number[] = [];
    fixture.componentInstance.pageSizeChange.subscribe((size) => sizes.push(size));
    await render(2, 5);
    expect(sizeSelect().textContent?.trim()).toBe('20');

    sizeSelect().click();
    await fixture.whenStable();
    el.querySelector<HTMLElement>('#page-size-option-100')!.click();
    expect(sizes).toEqual([100]);
    expect(events).toEqual([]);

    await render(1, 2, 50);
    expect(sizeSelect().textContent?.trim()).toBe('50');
  });
});
