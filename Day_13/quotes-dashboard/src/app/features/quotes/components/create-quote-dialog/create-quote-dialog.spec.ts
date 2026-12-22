/**
 * CreateQuoteDialog: the Create Quote button, the popup around the existing
 * CreateQuoteForm, focus handling, closing rules and the success toast.
 *
 * jsdom has no <dialog>.showModal(): installDialogTestDouble only toggles `open`.
 * The browser's own focus trap / inert page / backdrop are NOT proven here.
 * Responses are flushed with HttpTestingController; bodies are test inputs.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { installDialogTestDouble } from '../../../../../testing/dialog-test-double';
import { QuoteResponse } from '../../../../core/models/quote.models';
import { CreateQuoteDialog, TOAST_DURATION_MS } from './create-quote-dialog';

const createdQuote: QuoteResponse = {
  id: 77,
  author: 'Robert Frost',
  text: 'Two roads diverged in a yellow wood.',
  likeCount: 0,
  isLikedByCurrentUser: false,
};

describe('CreateQuoteDialog', () => {
  let fixture: ComponentFixture<CreateQuoteDialog>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let created: QuoteResponse[];

  const trigger = () => el.querySelector<HTMLButtonElement>('button.create-quote-trigger')!;
  const dialog = () => el.querySelector<HTMLDialogElement>('dialog.create-quote-dialog')!;
  const closeButton = () => el.querySelector<HTMLButtonElement>('.create-quote-dialog__close')!;
  const author = () => el.querySelector<HTMLInputElement>('#create-quote-author')!;
  const text = () => el.querySelector<HTMLTextAreaElement>('#create-quote-text')!;
  const toastRegion = () => el.querySelector('.toast-region')!;

  async function type(control: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
    control.value = value;
    control.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  async function openDialog(): Promise<void> {
    trigger().click();
    await fixture.whenStable();
  }

  async function fillValidAndSubmit(): Promise<void> {
    await type(author(), 'Robert Frost');
    await type(text(), 'Two roads diverged in a yellow wood.');
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    TestBed.tick(); // whenStable() would wait for the pending request
  }

  async function pressEscape(): Promise<void> {
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
    await fixture.whenStable();
  }

  beforeAll(() => installDialogTestDouble());

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [CreateQuoteDialog],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CreateQuoteDialog);
    el = fixture.nativeElement as HTMLElement;
    created = [];
    fixture.componentInstance.created.subscribe((quote) => created.push(quote));
    fixture.componentRef.setInput('canCreate', true);
    await fixture.whenStable();
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  it('signed out: a "Login to Create Quote" button to /login with a decorative pen icon, no dialog', async () => {
    fixture.componentRef.setInput('canCreate', false);
    await fixture.whenStable();
    const link = el.querySelector<HTMLAnchorElement>('a.create-quote-trigger')!;
    expect(link.textContent?.trim()).toBe('Login to Create Quote');
    expect(link.getAttribute('href')).toBe('/login');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(dialog()).toBeNull();
  });

  it('closed at first: only the Create Quote button shows', () => {
    expect(trigger().textContent?.trim()).toBe('Create Quote');
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(dialog().open).toBe(false);
  });

  it('opens a labelled modal with the form, and focus moves to Author', async () => {
    await openDialog();
    expect(dialog().open).toBe(true);
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(dialog().getAttribute('aria-labelledby')).toBe('create-quote-dialog-heading');
    expect(el.querySelector('#create-quote-dialog-heading')?.textContent?.trim()).toBe('Create a quote');
    expect(closeButton().getAttribute('aria-label')).toBe('Close create quote dialog');
    expect(document.activeElement).toBe(author());
  });

  it('close button, Escape and a backdrop click close it; focus returns to the Create Quote button', async () => {
    await openDialog();
    closeButton().click();
    await fixture.whenStable();
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(trigger());

    await openDialog();
    await pressEscape();
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(trigger());

    await openDialog();
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true })); // target is the dialog = backdrop
    await fixture.whenStable();
    expect(dialog().open).toBe(false);

    // A click inside the panel does not close it.
    await openDialog();
    author().click();
    await fixture.whenStable();
    expect(dialog().open).toBe(true);
  });

  it('typed values survive closing and reopening', async () => {
    await openDialog();
    await type(author(), 'Maya Angelou');
    await type(text(), 'Still I rise.');
    await pressEscape();
    await openDialog();
    expect(author().value).toBe('Maya Angelou');
    expect(text().value).toBe('Still I rise.');
  });

  it('while submitting: cannot be closed by button, Escape or backdrop', async () => {
    await openDialog();
    await fillValidAndSubmit();
    const request = http.expectOne('/api/quotes');

    expect(closeButton().disabled).toBe(true);
    closeButton().click();
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    TestBed.tick();
    expect(dialog().open).toBe(true);

    request.flush({ errors: { Author: ['Author is not allowed.'] } }, { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();
    expect(closeButton().disabled).toBe(false);
  });

  it('failure keeps the popup open with the values and the error; no toast, no `created`', async () => {
    await openDialog();
    await fillValidAndSubmit();
    http.expectOne('/api/quotes').flush('boom', { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();

    expect(dialog().open).toBe(true);
    expect(author().value).toBe('Robert Frost');
    expect(el.querySelector('.create-quote__general-error')?.textContent).toContain('HTTP 500');
    expect(toastRegion().textContent?.trim()).toBe('');
    expect(created).toEqual([]);
  });

  it('success: the popup closes, a bottom-right toast is announced and then dismissed', async () => {
    await openDialog();
    await fillValidAndSubmit();
    const request = http.expectOne('/api/quotes');

    // Fake timers only from here, and render with TestBed.tick(): whenStable() needs real timers.
    vi.useFakeTimers();
    request.flush(createdQuote, { status: 201, statusText: 'Created' });
    TestBed.tick();

    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(trigger());
    expect(created).toEqual([createdQuote]);
    expect(toastRegion().getAttribute('role')).toBe('status');
    expect(toastRegion().querySelector('.toast__message')?.textContent?.trim()).toBe('Quote created successfully!');
    expect(toastRegion().querySelector('.toast__icon')?.getAttribute('aria-hidden')).toBe('true');

    vi.advanceTimersByTime(TOAST_DURATION_MS - 100);
    TestBed.tick();
    expect(toastRegion().querySelector('.toast')).not.toBeNull();
    vi.advanceTimersByTime(100);
    TestBed.tick();
    expect(toastRegion().querySelector('.toast')).toBeNull();
  });

  it('the toast can be dismissed with its close button', async () => {
    await openDialog();
    await fillValidAndSubmit();
    http.expectOne('/api/quotes').flush(createdQuote, { status: 201, statusText: 'Created' });
    await fixture.whenStable();

    const dismiss = toastRegion().querySelector<HTMLButtonElement>('.toast__dismiss')!;
    expect(dismiss.getAttribute('aria-label')).toBe('Dismiss notification');
    dismiss.click();
    await fixture.whenStable();
    expect(toastRegion().querySelector('.toast')).toBeNull();

    // After a success the form was reset: reopening shows it empty.
    await openDialog();
    expect(author().value).toBe('');
    expect(text().value).toBe('');
  });
});
