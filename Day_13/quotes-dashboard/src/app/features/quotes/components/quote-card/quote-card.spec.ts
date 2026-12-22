/**
 * QuoteCard rendering and events (component only, no HTTP).
 *
 * The quote below is a component INPUT used to check rendering; it is not
 * backend data and proves nothing about the API. Live API behaviour is covered
 * by quotes.store.likes.integration.spec.ts and dashboard-page.spec.ts.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { LikeFeedback } from '../../state/quotes.store';
import { QuoteCard } from './quote-card';

const INPUT_QUOTE: QuoteResponse = {
  id: 42,
  author: 'Component Input Author',
  text: 'Component input text used only to test rendering.',
  likeCount: 3,
  isLikedByCurrentUser: false,
};

describe('QuoteCard', () => {
  let fixture: ComponentFixture<QuoteCard>;
  let el: HTMLElement;
  let emitted: number[];

  async function render(inputs: {
    quote?: QuoteResponse;
    canLike: boolean;
    pending?: boolean;
    feedback?: LikeFeedback | null;
  }): Promise<void> {
    fixture.componentRef.setInput('quote', inputs.quote ?? INPUT_QUOTE);
    fixture.componentRef.setInput('canLike', inputs.canLike);
    fixture.componentRef.setInput('pending', inputs.pending ?? false);
    fixture.componentRef.setInput('feedback', inputs.feedback ?? null);
    await fixture.whenStable();
  }

  const likeButton = () => el.querySelector<HTMLButtonElement>('button.quote-card__like');

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [QuoteCard], providers: [provideRouter([])] });
    fixture = TestBed.createComponent(QuoteCard);
    el = fixture.nativeElement as HTMLElement;
    emitted = [];
    fixture.componentInstance.toggleLike.subscribe((id) => emitted.push(id));
  });

  it('shows text, author and like count (singular and plural)', async () => {
    await render({ canLike: true });
    expect(el.querySelector('.quote-card__text')?.textContent).toContain(INPUT_QUOTE.text);
    expect(el.querySelector('.quote-card__author')?.textContent).toContain(INPUT_QUOTE.author);
    expect(el.querySelector('.quote-card__likes')?.textContent?.trim()).toBe('3 likes');

    await render({ canLike: true, quote: { ...INPUT_QUOTE, likeCount: 1 } });
    expect(el.querySelector('.quote-card__likes')?.textContent?.trim()).toBe('1 like');
  });

  it('anonymous: "Login to Like" heart button linking to /login and NO like button', async () => {
    await render({ canLike: false });

    const link = el.querySelector<HTMLAnchorElement>('a.quote-card__login');
    expect(link?.textContent?.trim()).toBe('Login to Like');
    expect(link?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(link?.getAttribute('href')).toBe('/login');
    expect(likeButton()).toBeNull();
    expect(emitted).toEqual([]);
  });

  it('signed in: "Like" when not liked, "Unlike" when liked; click emits the quote id', async () => {
    await render({ canLike: true });
    expect(likeButton()?.textContent?.trim()).toBe('Like');
    likeButton()!.click();
    expect(emitted).toEqual([42]);

    await render({ canLike: true, quote: { ...INPUT_QUOTE, isLikedByCurrentUser: true } });
    expect(likeButton()?.textContent?.trim()).toBe('Unlike');
  });

  it('accessible names say which quote; the heart is decorative; a liked card is marked', async () => {
    await render({ canLike: true });
    expect(likeButton()?.getAttribute('aria-label')).toBe(`Like quote by ${INPUT_QUOTE.author}`);
    expect(el.querySelector('.quote-card__heart')?.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('.quote-card--liked')).toBeNull();
    expect(likeButton()?.classList.contains('quote-card__like--liked')).toBe(false);
    expect(likeButton()?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    await render({ canLike: true, quote: { ...INPUT_QUOTE, isLikedByCurrentUser: true } });
    expect(likeButton()?.getAttribute('aria-label')).toBe(`Unlike quote by ${INPUT_QUOTE.author}`);
    expect(el.querySelector('.quote-card--liked')).not.toBeNull();
    expect(likeButton()?.classList.contains('quote-card__like--liked')).toBe(true);

    await render({ canLike: false });
    expect(el.querySelector('a.quote-card__login')?.getAttribute('aria-label')).toBe(
      `Login to Like the quote by ${INPUT_QUOTE.author}`,
    );
  });

  it('pending: button disabled with a progress label, and clicks do not emit', async () => {
    await render({ canLike: true, pending: true });

    expect(likeButton()?.disabled).toBe(true);
    expect(likeButton()?.textContent?.trim()).toBe('Liking…');
    likeButton()!.click();
    fixture.componentInstance['onToggle'](); // even a programmatic call is ignored while pending
    expect(emitted).toEqual([]);

    await render({ canLike: true, pending: true, quote: { ...INPUT_QUOTE, isLikedByCurrentUser: true } });
    expect(likeButton()?.textContent?.trim()).toBe('Unliking…');
  });

  it('"View details" emits the quote id; a selected card is marked and says so', async () => {
    const details: number[] = [];
    fixture.componentInstance.viewDetails.subscribe((id) => details.push(id));
    const detailsButton = () => el.querySelector<HTMLButtonElement>('button.quote-card__details')!;

    await render({ canLike: false });
    expect(detailsButton().textContent?.trim()).toBe('View details');
    expect(detailsButton().getAttribute('aria-label')).toBe(`View details of the quote by ${INPUT_QUOTE.author}`);
    expect(el.querySelector('.quote-card--selected')).toBeNull();
    detailsButton().click();
    expect(details).toEqual([42]);
    expect(emitted).toEqual([]); // not a like

    fixture.componentRef.setInput('selected', true);
    await fixture.whenStable();
    expect(el.querySelector('.quote-card--selected')?.getAttribute('aria-current')).toBe('true');
    expect(detailsButton().textContent?.trim()).toBe('Showing details');
  });

  it('feedback: errors use role="alert", other messages role="status", each with its own style', async () => {
    const cases: [LikeFeedback['kind'], string, string][] = [
      ['error', 'alert--error', 'alert'],
      ['warning', 'alert--warning', 'status'],
      ['success', 'alert--success', 'status'],
      ['login-required', 'alert--info', 'status'],
    ];
    for (const [kind, cssClass, role] of cases) {
      await render({ canLike: true, feedback: { kind, message: `message for ${kind}` } });
      const message = el.querySelector('.quote-card__feedback');
      expect(message?.textContent?.trim()).toBe(`message for ${kind}`);
      expect(message?.classList.contains(cssClass)).toBe(true);
      expect(message?.getAttribute('role')).toBe(role);
    }

    await render({ canLike: true, feedback: null });
    expect(el.querySelector('.quote-card__feedback')).toBeNull();
  });
});
