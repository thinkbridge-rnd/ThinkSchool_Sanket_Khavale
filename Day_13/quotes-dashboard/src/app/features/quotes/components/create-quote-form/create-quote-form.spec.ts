/**
 * CreateQuoteForm: empty, invalid, submitting, server-error and success states,
 * plus the accessibility wiring (labels, aria-invalid, aria-describedby, focus).
 *
 * HttpTestingController controls WHEN and HOW POST /api/quotes answers. The
 * response bodies are test inputs shaped like the backend's QuoteResponse and
 * ValidationProblem; they prove nothing about the API itself.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { QuoteResponse } from '../../../../core/models/quote.models';
import { CreateQuoteForm } from './create-quote-form';

const createdQuote: QuoteResponse = {
  id: 501,
  author: 'Robert Frost',
  text: 'Two roads diverged in a yellow wood.',
  likeCount: 0,
  isLikedByCurrentUser: false,
};

describe('CreateQuoteForm', () => {
  let fixture: ComponentFixture<CreateQuoteForm>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let created: QuoteResponse[];

  const author = () => el.querySelector<HTMLInputElement>('#create-quote-author')!;
  const text = () => el.querySelector<HTMLTextAreaElement>('#create-quote-text')!;
  const submitButton = () => el.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const form = () => el.querySelector<HTMLFormElement>('form')!;
  const errorOf = (field: 'author' | 'text') => el.querySelector(`#create-quote-${field}-error`)?.textContent?.trim() ?? null;
  const overlay = () => el.querySelector('.create-quote__overlay');
  const status = () => el.querySelector('[role="status"]')!;
  const generalAlert = () => el.querySelector('.create-quote__general-error')!;

  async function type(control: HTMLInputElement | HTMLTextAreaElement, value: string, blur = true): Promise<void> {
    control.value = value;
    control.dispatchEvent(new Event('input'));
    if (blur) control.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
  }

  /** What a keyboard user's Enter or a click on the submit button does. */
  async function submit(): Promise<void> {
    form().dispatchEvent(new Event('submit', { cancelable: true }));
    // Render synchronously: whenStable() would wait for a pending HTTP request.
    TestBed.tick();
  }

  async function fillValid(): Promise<void> {
    await type(author(), 'Robert Frost');
    await type(text(), 'Two roads diverged in a yellow wood.');
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [CreateQuoteForm],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CreateQuoteForm);
    el = fixture.nativeElement as HTMLElement;
    created = [];
    fixture.componentInstance.created.subscribe((quote) => created.push(quote));
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  it('renders labelled controls with unique ids and shows no errors before interaction', () => {
    expect(el.querySelector('label[for="create-quote-author"]')?.textContent?.trim()).toBe('Author');
    expect(el.querySelector('label[for="create-quote-text"]')?.textContent?.trim()).toBe('Quote text');
    expect(text().tagName).toBe('TEXTAREA');
    expect(author().getAttribute('aria-invalid')).toBe('false');
    expect(author().getAttribute('aria-describedby')).toBe('create-quote-author-hint');
    expect(errorOf('author')).toBeNull();
    expect(errorOf('text')).toBeNull();
    expect(overlay()).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  it('empty submit: required messages, aria-invalid, and focus moves to Author; no request', async () => {
    await submit();
    await fixture.whenStable();

    expect(errorOf('author')).toBe('Error: Author is required.');
    expect(errorOf('text')).toBe('Error: Quote text is required.');
    expect(author().getAttribute('aria-invalid')).toBe('true');
    expect(text().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(author());
    http.expectNone('/api/quotes');
  });

  it('focus goes to the first INVALID field: Text when only Text is wrong', async () => {
    await type(author(), 'Robert Frost');
    await submit();
    await fixture.whenStable();
    expect(errorOf('author')).toBeNull();
    expect(document.activeElement).toBe(text());
  });

  it('invalid values show the matching message after the field is touched', async () => {
    await type(author(), '    ');
    expect(errorOf('author')).toBe('Error: Author cannot contain only spaces.');

    await type(author(), 'a'.repeat(201));
    expect(errorOf('author')).toBe('Error: Author must be 200 characters or fewer (currently 201).');
    expect(el.querySelector('.create-quote__counter--over')?.textContent).toContain('201 / 200');

    await type(author(), '...');
    expect(errorOf('author')).toBe('Error: Author must contain at least one letter or number.');

    await type(author(), 'Bad\u0007Author');
    expect(errorOf('author')).toContain('control characters');

    await type(author(), 'Ganesh123');
    expect(errorOf('author')).toBe(
      'Error: Author name can contain only English letters, spaces, hyphens, apostrophes, and periods.',
    );
    expect(author().getAttribute('aria-invalid')).toBe('true');
    expect(author().getAttribute('aria-describedby')).toBe('create-quote-author-hint create-quote-author-error');

    await type(text(), 'x'.repeat(1001));
    expect(errorOf('text')).toBe('Error: Quote text must be 1000 characters or fewer (currently 1001).');

    await type(text(), '\t\n ');
    expect(errorOf('text')).toBe('Error: Quote text cannot contain only spaces.');
  });

  it('fewer than 3 English letters: message on each field and no request', async () => {
    await type(author(), 'AB');
    await type(text(), '??2');
    await submit();
    await fixture.whenStable();
    expect(errorOf('author')).toBe('Error: Author must contain at least 3 English letters (A–Z).');
    expect(errorOf('text')).toBe('Error: Quote text must contain at least 3 English letters (A–Z).');
    http.expectNone('/api/quotes');
  });

  it('aria-describedby only points at elements that are rendered', async () => {
    const idsResolve = (control: HTMLElement) =>
      control
        .getAttribute('aria-describedby')!
        .split(' ')
        .every((id) => el.querySelector(`#${id}`) !== null);

    expect(idsResolve(author()) && idsResolve(text())).toBe(true);

    await type(author(), '');
    expect(author().getAttribute('aria-describedby')).toBe('create-quote-author-hint create-quote-author-error');
    expect(idsResolve(author())).toBe(true);

    await type(author(), 'Fixed');
    expect(author().getAttribute('aria-describedby')).toBe('create-quote-author-hint');
    expect(idsResolve(author())).toBe(true);
  });

  it('submitting: dimmed form under an overlay with a spinner and both texts, disabled button, a second submit sends nothing', async () => {
    await fillValid();
    await submit();

    const request = http.expectOne('/api/quotes');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ author: 'Robert Frost', text: 'Two roads diverged in a yellow wood.' });
    expect(Object.keys(request.request.body as object)).toEqual(['author', 'text']);

    expect(overlay()).not.toBeNull();
    expect(status().contains(overlay())).toBe(true);
    expect(el.querySelector('.create-quote--busy')).not.toBeNull(); // dims the form
    const spinner = overlay()!.querySelector('.create-quote__spinner')!;
    expect(spinner.getAttribute('aria-hidden')).toBe('true');
    // Spinner first, then the two texts below it.
    expect(overlay()!.firstElementChild).toBe(spinner);
    expect(overlay()!.querySelector('.create-quote__overlay-title')?.textContent?.trim()).toBe('Submitting...');
    expect(overlay()!.querySelector('.create-quote__overlay-message')?.textContent?.trim()).toBe(
      'Please wait while your quote is being saved.',
    );
    expect(fixture.componentInstance.busy()).toBe(true);
    expect(submitButton().disabled).toBe(true);
    expect(form().getAttribute('aria-busy')).toBe('true');

    // Enter / repeated clicks while the POST runs.
    await submit();
    await submit();
    http.expectNone('/api/quotes');

    request.flush(createdQuote, { status: 201, statusText: 'Created' });
    await fixture.whenStable();
    expect(overlay()).toBeNull();
    expect(el.querySelector('.create-quote--busy')).toBeNull();
    expect(fixture.componentInstance.busy()).toBe(false);
  });

  it('sends the raw values exactly as typed (the backend normalises them itself)', async () => {
    await type(author(), '  Robert\tFrost ');
    await type(text(), 'Line one\nLine two');
    await submit();
    const request = http.expectOne('/api/quotes');
    expect(request.request.body).toEqual({ author: '  Robert\tFrost ', text: 'Line one\nLine two' });
    request.flush(createdQuote, { status: 201, statusText: 'Created' });
  });

  it('success: form reset without errors, `created` emitted, focus not moved', async () => {
    await fillValid();
    submitButton().focus();
    await submit();
    http.expectOne('/api/quotes').flush(createdQuote, { status: 201, statusText: 'Created' });
    await fixture.whenStable();

    expect(author().value).toBe('');
    expect(text().value).toBe('');
    expect(errorOf('author')).toBeNull();
    expect(errorOf('text')).toBeNull();
    expect(author().getAttribute('aria-invalid')).toBe('false');
    expect(submitButton().disabled).toBe(false);
    expect(created).toEqual([createdQuote]);
    expect(document.activeElement).toBe(submitButton());
  });

  it('server validation error: messages beside the right fields, values kept, cleared on edit', async () => {
    await fillValid();
    await submit();
    http.expectOne('/api/quotes').flush(
      { title: 'One or more validation errors occurred.', status: 400, errors: { Text: ['Text is not allowed.'] } },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();

    expect(errorOf('text')).toBe('Error: Text is not allowed.');
    expect(errorOf('author')).toBeNull();
    expect(text().getAttribute('aria-invalid')).toBe('true');
    expect(text().getAttribute('aria-describedby')).toContain('create-quote-text-error');
    expect(document.activeElement).toBe(text());
    expect(generalAlert().textContent?.trim()).toBe('');
    expect(overlay()).toBeNull();
    expect(submitButton().disabled).toBe(false);
    expect(author().value).toBe('Robert Frost');
    expect(text().value).toBe('Two roads diverged in a yellow wood.');
    expect(created).toEqual([]);

    await type(text(), 'Two roads diverged in a yellow wood!');
    expect(errorOf('text')).toBeNull();
    expect(text().getAttribute('aria-invalid')).toBe('false');
  });

  it('server Author error goes to Author', async () => {
    await fillValid();
    await submit();
    http.expectOne('/api/quotes').flush(
      { errors: { Author: ['Author must contain at least one letter or digit.'] } },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();
    expect(errorOf('author')).toBe('Error: Author must contain at least one letter or digit.');
    expect(errorOf('text')).toBeNull();
    expect(document.activeElement).toBe(author());
  });

  it('general server error: shown in the alert area, loader gone, values kept', async () => {
    await fillValid();
    await submit();
    http.expectOne('/api/quotes').flush('Internal error', { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();

    expect(generalAlert().getAttribute('role')).toBe('alert');
    expect(generalAlert().textContent?.trim()).toBe('The Quotes API is unavailable or failed (HTTP 500).');
    expect(overlay()).toBeNull();
    expect(submitButton().disabled).toBe(false);
    expect(errorOf('author')).toBeNull();
    expect(errorOf('text')).toBeNull();
    expect(author().value).toBe('Robert Frost');
  });

  it('authorization errors get understandable messages', async () => {
    await fillValid();
    await submit();
    http.expectOne('/api/quotes').flush(null, { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(generalAlert().textContent?.trim()).toBe('Your account is not allowed to create quotes.');

    // The next attempt clears the old message while it runs.
    await submit();
    expect(generalAlert().textContent?.trim()).toBe('');
    http.expectOne('/api/quotes').flush(createdQuote, { status: 201, statusText: 'Created' });
  });

  describe('field state', () => {
    /** `form` is protected; only its state flags are read here. */
    const state = (name: 'author' | 'text') => {
      const field = fixture.componentInstance['form'][name]();
      return { touched: field.touched(), dirty: field.dirty() };
    };
    const untouched = { touched: false, dirty: false };

    it('typing makes only that field dirty, leaving it makes it touched', async () => {
      expect(state('author')).toEqual(untouched);
      await type(author(), 'Robert Frost', false);
      expect(state('author')).toEqual({ touched: false, dirty: true });
      author().dispatchEvent(new Event('blur'));
      expect(state('author')).toEqual({ touched: true, dirty: true });
      expect(state('text')).toEqual(untouched);
    });

    it('an error stays hidden while typing, until the field is left', async () => {
      await type(author(), '123', false);
      expect(errorOf('author')).toBeNull();
      author().dispatchEvent(new Event('blur'));
      await fixture.whenStable();
      expect(errorOf('author')).toContain('only English letters');
    });

    it('a valid submit does not touch the fields; success resets every flag', async () => {
      await type(author(), 'Robert Frost', false);
      await type(text(), 'Two roads diverged.', false);
      await submit();
      expect(state('author')).toEqual({ touched: false, dirty: true });
      expect(state('text')).toEqual({ touched: false, dirty: true });

      http.expectOne('/api/quotes').flush(createdQuote, { status: 201, statusText: 'Created' });
      await fixture.whenStable();
      expect(state('author')).toEqual(untouched);
      expect(state('text')).toEqual(untouched);
    });

    it('an invalid submit touches both fields but makes neither dirty', async () => {
      await submit();
      expect(state('author')).toEqual({ touched: true, dirty: false });
      expect(state('text')).toEqual({ touched: true, dirty: false });
    });

    it('a server error touches only its own field', async () => {
      await type(author(), 'Robert Frost', false);
      await type(text(), 'Two roads diverged.', false);
      await submit();
      http.expectOne('/api/quotes').flush({ errors: { Text: ['No.'] } }, { status: 400, statusText: 'Bad Request' });
      expect(state('author').touched).toBe(false);
      expect(state('text').touched).toBe(true);
    });
  });

  it('server field error: blocks resubmitting, survives edits to the other field, clears on its own edit', async () => {
    await fillValid();
    await submit();
    http.expectOne('/api/quotes').flush(
      { errors: { Text: ['Text is not allowed.'], Other: ['Something else.'] } },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();
    // Field and general errors stay in their own places.
    expect(errorOf('text')).toBe('Error: Text is not allowed.');
    expect(generalAlert().textContent?.trim()).toBe('Something else.');

    await submit();
    http.expectNone('/api/quotes');

    await type(author(), 'Emily Dickinson');
    expect(errorOf('text')).toBe('Error: Text is not allowed.');

    await type(text(), 'Hope is the thing with feathers.');
    expect(errorOf('text')).toBeNull();
    await submit();
    const retry = http.expectOne('/api/quotes');
    expect(retry.request.body).toEqual({ author: 'Emily Dickinson', text: 'Hope is the thing with feathers.' });
    retry.flush(createdQuote, { status: 201, statusText: 'Created' });
  });

  it('invalid submit: the message is already rendered and linked when the field gets focus', async () => {
    let atFocus: { message: string | null; describedBy: string | null } | undefined;
    author().addEventListener('focus', () => {
      atFocus = { message: errorOf('author'), describedBy: author().getAttribute('aria-describedby') };
    });
    await submit();
    await fixture.whenStable();
    expect(atFocus).toEqual({
      message: 'Error: Author is required.',
      describedBy: 'create-quote-author-hint create-quote-author-error',
    });
  });

  it('adds no native required/maxlength attributes, so over-limit typing is still possible', () => {
    for (const control of [author(), text()]) {
      expect(control.hasAttribute('required')).toBe(false);
      expect(control.hasAttribute('maxlength')).toBe(false);
    }
  });

  it('the controls are read-only only while the POST runs', async () => {
    await fillValid();
    expect(author().readOnly || text().readOnly).toBe(false);
    await submit();
    expect(author().readOnly && text().readOnly).toBe(true);
    http.expectOne('/api/quotes').flush('Internal error', { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    expect(author().readOnly || text().readOnly).toBe(false);
  });
});
