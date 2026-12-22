/**
 * QuoteDetail modal: rendering per status and the ways to dismiss it (component only, no HTTP).
 * The quote below is a component INPUT used to check rendering; it is not backend data.
 * jsdom has no showModal(), so a test double toggles `open` (see src/testing/dialog-test-double.ts).
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { QuoteDetailStatus } from '../../state/quote-detail.store';
import { installDialogTestDouble } from '../../../../../testing/dialog-test-double';
import { QuoteDetail } from './quote-detail';

const INPUT_QUOTE: QuoteResponse = {
  id: 42,
  author: 'Component Input Author',
  text: 'Component input text used only to test rendering.',
  likeCount: 1,
  isLikedByCurrentUser: true,
};

describe('QuoteDetail', () => {
  let fixture: ComponentFixture<QuoteDetail>;
  let el: HTMLElement;
  let events: string[];

  async function render(
    status: QuoteDetailStatus,
    extra: { quote?: QuoteResponse | null; error?: string | null; canLike?: boolean } = {},
  ): Promise<void> {
    fixture.componentRef.setInput('status', status);
    fixture.componentRef.setInput('quote', extra.quote ?? null);
    fixture.componentRef.setInput('error', extra.error ?? null);
    fixture.componentRef.setInput('canLike', extra.canLike ?? false);
    await fixture.whenStable();
  }

  const dialog = () => el.querySelector<HTMLDialogElement>('dialog')!;
  const button = (label: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);

  beforeAll(() => installDialogTestDouble());

  beforeEach(() => {
    fixture = TestBed.createComponent(QuoteDetail);
    el = fixture.nativeElement as HTMLElement;
    events = [];
    fixture.componentInstance.retry.subscribe(() => events.push('retry'));
    fixture.componentInstance.dismiss.subscribe(() => events.push('dismiss'));
  });

  it('idle: the modal is closed', async () => {
    await render('idle');
    expect(dialog().open).toBe(false);
  });

  it('a selection opens the modal, labelled by its heading, with focus on the heading; idle closes it', async () => {
    await render('loading');
    expect(dialog().open).toBe(true);
    expect(dialog().getAttribute('aria-labelledby')).toBe('quote-detail-heading');
    expect(el.querySelector('#quote-detail-heading')?.textContent?.trim()).toBe('Quote details');
    expect(document.activeElement).toBe(el.querySelector('#quote-detail-heading'));
    expect(button('Close')).toBeDefined();

    await render('idle');
    expect(dialog().open).toBe(false);
  });

  it('loading: a status message and skeleton', async () => {
    await render('loading');
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Loading quote details…');
    expect(el.querySelector('.quote-detail__skeleton')).not.toBeNull();
  });

  it('error: alert with the message and Retry; Close emits dismiss', async () => {
    await render('error', { error: 'Cannot reach the server.' });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Cannot reach the server.');
    button('Retry')!.click();
    button('Close')!.click();
    expect(events).toEqual(['retry', 'dismiss']);
  });

  it('not-found: explains the quote does not exist, no Retry', async () => {
    await render('not-found');
    expect(el.textContent).toContain('Quote not found');
    expect(button('Retry')).toBeUndefined();
  });

  it('ready: text, author, id and likes; "Your like" only when signed in', async () => {
    await render('ready', { quote: INPUT_QUOTE });
    expect(el.querySelector('.quote-detail__text')?.textContent).toContain(INPUT_QUOTE.text);
    expect(el.querySelector('.quote-detail__author')?.textContent).toContain(INPUT_QUOTE.author);
    expect(el.textContent).toContain('#42');
    expect(el.querySelector('.quote-detail__likes')?.textContent?.trim()).toBe('1 like');
    expect(el.querySelector('.quote-detail__liked')).toBeNull();

    await render('ready', { quote: { ...INPUT_QUOTE, likeCount: 5 }, canLike: true });
    expect(el.querySelector('.quote-detail__likes')?.textContent?.trim()).toBe('5 likes');
    expect(el.querySelector('.quote-detail__liked')?.textContent?.trim()).toBe(
      'You like this quote',
    );
  });

  it('Escape (the dialog cancel event) emits dismiss and leaves closing to the state', async () => {
    await render('ready', { quote: INPUT_QUOTE });
    const cancel = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(events).toEqual(['dismiss']);
  });

  it('a click on the backdrop emits dismiss; a click inside the content does not', async () => {
    await render('ready', { quote: INPUT_QUOTE });
    el.querySelector<HTMLElement>('.quote-detail__text')!.click();
    expect(events).toEqual([]);

    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(events).toEqual(['dismiss']);
  });
});
