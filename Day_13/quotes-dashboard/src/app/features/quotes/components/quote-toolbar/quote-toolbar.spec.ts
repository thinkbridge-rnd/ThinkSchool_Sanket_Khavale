/** QuoteToolbar is presentational: it shows its inputs and emits; the store filters. */
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuoteFilter } from '../../state/quotes.store';
import { QuoteToolbar } from './quote-toolbar';

describe('QuoteToolbar', () => {
  let fixture: ComponentFixture<QuoteToolbar>;
  let el: HTMLElement;
  let queries: string[];
  let filters: QuoteFilter[];
  let clears: number;
  let randoms: number;

  const input = () => el.querySelector<HTMLInputElement>('#quote-search')!;
  const radios = () => Array.from(el.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.replace(/\s+/g, ' ').trim() === label) ?? null;

  async function render(query: string, filter: QuoteFilter): Promise<void> {
    fixture.componentRef.setInput('query', query);
    fixture.componentRef.setInput('filter', filter);
    await fixture.whenStable();
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(QuoteToolbar);
    el = fixture.nativeElement as HTMLElement;
    queries = [];
    filters = [];
    clears = 0;
    randoms = 0;
    fixture.componentInstance.queryChange.subscribe((q) => queries.push(q));
    fixture.componentInstance.filterChange.subscribe((f) => filters.push(f));
    fixture.componentInstance.clearSearch.subscribe(() => clears++);
    fixture.componentInstance.pickRandom.subscribe(() => randoms++);
    fixture.componentRef.setInput('loadedCount', 20);
    await render('', 'all');
  });

  it('search box: labelled, described, and every keystroke is emitted', () => {
    expect(el.querySelector('label[for="quote-search"]')?.textContent).toBe('Search quotes');
    expect(input().getAttribute('aria-describedby')).toBe('quote-search-hint');
    expect(el.querySelector('#quote-search-hint')?.textContent).toContain('Searches the 20 quotes loaded on this page.');
    expect(el.querySelector('[role="search"]')).not.toBeNull();

    input().value = 'frost';
    input().dispatchEvent(new Event('input'));
    expect(queries).toEqual(['frost']);
  });

  it('Clear appears only with a query, emits, and returns focus to the search box', async () => {
    expect(button('Clear search')).toBeNull();

    await render('frost', 'all');
    expect(input().value).toBe('frost');
    button('Clear search')!.click();
    expect(clears).toBe(1);
    expect(document.activeElement).toBe(input());
  });

  it('filter: native radios in a labelled group; the checked one follows the input; a change is emitted', async () => {
    expect(el.querySelector('fieldset legend')?.textContent).toBe('Show');
    expect(radios().map((r) => r.closest('label')?.textContent?.trim())).toEqual(['All quotes', 'Most liked', 'Random quote']);
    expect(new Set(radios().map((r) => r.name)).size).toBe(1); // one group: arrow keys move between them
    expect(radios().map((r) => r.checked)).toEqual([true, false, false]);

    radios()[1].click();
    expect(filters).toEqual(['most-liked']);

    await render('', 'most-liked');
    expect(radios().map((r) => r.checked)).toEqual([false, true, false]);
    expect(el.textContent).toContain('most likes first');
  });

  it('"Show another" exists only in Random mode and emits pickRandom', async () => {
    expect(button('Show another')).toBeNull();

    await render('', 'random');
    expect(el.textContent).toContain('One random quote from this page.');
    button('Show another')!.click();
    expect(randoms).toBe(1);
  });
});
