/**
 * SummaryCards is presentational: these tests check what it renders for given
 * inputs. The numbers below are test inputs, not backend data; the real API
 * values are checked in dashboard-page.spec.ts.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuoteSummary, SummaryCards } from './summary-cards';

const INPUT: QuoteSummary = {
  totalOnServer: 12345,
  loadedOnPage: 20,
  showing: 3,
  likesOnPage: 7,
  page: 4,
  totalPages: 618,
};

describe('SummaryCards', () => {
  let fixture: ComponentFixture<SummaryCards>;
  let el: HTMLElement;

  const values = () =>
    Array.from(el.querySelectorAll('app-stat-card')).map((card) => ({
      label: card.querySelector('.stat-card__label')?.textContent?.trim(),
      value: card.querySelector('.stat-card__value')?.textContent?.replace(/\s+/g, ' ').trim(),
      hint: card.querySelector('.stat-card__hint')?.textContent?.trim(),
    }));

  beforeEach(() => {
    fixture = TestBed.createComponent(SummaryCards);
    el = fixture.nativeElement as HTMLElement;
  });

  it('loading: every card shows a decorative shimmer and "Loading"; it ends with data or an error', async () => {
    const shimmers = () => el.querySelectorAll('.stat-card__shimmer[aria-hidden="true"]').length;
    fixture.componentRef.setInput('summary', null);
    fixture.componentRef.setInput('loading', true);
    await fixture.whenStable();
    expect(shimmers()).toBe(4);
    expect(values().map((card) => card.value)).toEqual(['Loading', 'Loading', 'Loading', 'Loading']);

    fixture.componentRef.setInput('loading', false); // failed: still no data
    await fixture.whenStable();
    expect(shimmers()).toBe(0);
    expect(values()[0].value).toContain('Not loaded yet');

    fixture.componentRef.setInput('summary', INPUT);
    await fixture.whenStable();
    expect(shimmers()).toBe(0);
    expect(values()[0].value).toBe('12,345');
  });

  it('no data and not loading: every card shows a dash ("Not loaded yet"), never 0', async () => {
    fixture.componentRef.setInput('summary', null);
    await fixture.whenStable();

    const cards = values();
    expect(cards.map((c) => c.label)).toEqual(['Quotes on server', 'Loaded on this page', 'Showing', 'Likes on this page']);
    for (const card of cards) {
      expect(card.value).toContain('Not loaded yet');
      expect(card.value).not.toContain('0');
    }
    expect(el.querySelector('h2')?.textContent).toBe('Summary');
  });

  it('with data: server total (formatted) and page numbers are shown separately', async () => {
    fixture.componentRef.setInput('summary', INPUT);
    await fixture.whenStable();

    expect(values()).toEqual([
      { label: 'Quotes on server', value: '12,345', hint: 'Total reported by the API' },
      { label: 'Loaded on this page', value: '20', hint: 'Page 4 of 618' },
      { label: 'Showing', value: '3', hint: 'After search and filter' },
      { label: 'Likes on this page', value: '7', hint: 'Across the loaded quotes' },
    ]);
  });

  it('empty server: says so instead of "Page 1 of 0"', async () => {
    const empty = { totalOnServer: 0, loadedOnPage: 0, showing: 0, likesOnPage: 0, page: 1, totalPages: 0 };
    fixture.componentRef.setInput('summary', empty);
    await fixture.whenStable();

    expect(values()[1].hint).toBe('No quotes on the server');
    expect(el.textContent).not.toContain('of 0');
  });

  it('no data yet: the page hint keeps its line, so the card does not grow later', async () => {
    fixture.componentRef.setInput('summary', null);
    fixture.componentRef.setInput('loading', true);
    await fixture.whenStable();

    expect(el.querySelectorAll('.stat-card__hint')).toHaveLength(4);
    expect(values()[1].hint).toBe('');
  });

  it('a real 0 is shown as 0', async () => {
    fixture.componentRef.setInput('summary', { ...INPUT, showing: 0, likesOnPage: 0 });
    await fixture.whenStable();
    expect(values()[2].value).toBe('0');
    expect(values()[3].value).toBe('0');
  });
});
