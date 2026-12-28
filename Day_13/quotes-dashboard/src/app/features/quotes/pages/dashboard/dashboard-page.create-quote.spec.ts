/**
 * DashboardPage <-> Create Quote wiring, with controlled HTTP.
 *
 * AuthService is replaced by a stub holding only the signals the dashboard and
 * stores read, so the signed-in and anonymous views can be chosen directly.
 * The real login is covered by the auth integration specs. Quote bodies here are
 * test inputs shaped like the backend's responses, not backend data.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ToastService } from '../../../../core/layout/toast/toast.service';
import { installDialogTestDouble } from '../../../../../testing/dialog-test-double';
import { AuthMode, AuthService } from '../../../../core/auth/auth.service';
import { QuotePageResponse } from '../../../../core/models/quote.models';
import { DEFAULT_PAGE_SIZE } from '../../state/quotes.store';
import { DashboardPage } from './dashboard-page';

const page = (totalCount: number): QuotePageResponse => ({
  items: [{ id: 1, author: 'Test input author', text: 'Test input text', likeCount: 0, isLikedByCurrentUser: false }],
  page: 1,
  size: DEFAULT_PAGE_SIZE,
  totalCount,
});

class AuthServiceStub {
  readonly authMode = signal<AuthMode>('anonymous');
  readonly isAuthenticated = computed(() => this.authMode() !== 'anonymous');
  readonly displayName = signal<string | null>(null);
  readonly sessionError = signal<string | null>(null);
}

describe('DashboardPage - Create Quote', () => {
  let fixture: ComponentFixture<DashboardPage>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let auth: AuthServiceStub;

  const listRequest = () => http.expectOne((req) => req.method === 'GET' && req.url === '/api/quotes');
  const createDialog = () => el.querySelector<HTMLDialogElement>('dialog.create-quote-dialog')!;

  beforeAll(() => installDialogTestDouble());

  beforeEach(() => {
    auth = new AuthServiceStub();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function render(mode: AuthMode): Promise<void> {
    auth.authMode.set(mode);
    fixture = TestBed.createComponent(DashboardPage);
    el = fixture.nativeElement as HTMLElement;
    TestBed.tick();
    listRequest().flush(page(5));
    await fixture.whenStable();
  }

  async function openAndSubmit(authorValue: string, textValue: string): Promise<void> {
    el.querySelector<HTMLButtonElement>('button.create-quote-trigger')!.click();
    await fixture.whenStable();
    const authorInput = el.querySelector<HTMLInputElement>('#create-quote-author')!;
    const textInput = el.querySelector<HTMLTextAreaElement>('#create-quote-text')!;
    authorInput.value = authorValue;
    authorInput.dispatchEvent(new Event('input'));
    textInput.value = textValue;
    textInput.dispatchEvent(new Event('input'));
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    TestBed.tick();
  }

  it('anonymous: "Login to Create Quote" button to /login, no form', async () => {
    await render('anonymous');
    expect(el.querySelector('app-create-quote-form')).toBeNull();
    const link = el.querySelector<HTMLAnchorElement>('a.create-quote-trigger')!;
    expect(link.textContent?.trim()).toBe('Login to Create Quote');
    expect(link.getAttribute('href')).toBe('/login?returnUrl=%2F');
  });

  it('signed in: only the Create Quote button shows, next to the Quotes heading; the form is collapsed', async () => {
    await render('internal');
    const header = el.querySelector('.results__header')!;
    expect(header.querySelector('#results-heading')).not.toBeNull();
    expect(header.querySelector('button.create-quote-trigger')?.textContent?.trim()).toBe('Create Quote');
    expect(createDialog().open).toBe(false);
  });

  it('a successful create closes the popup, shows the toast and reloads the page from the server', async () => {
    await render('internal');
    await openAndSubmit('Robert Frost', 'Two roads diverged in a yellow wood.');

    http
      .expectOne((req) => req.method === 'POST' && req.url === '/api/quotes')
      .flush({ ...page(6).items[0], id: 6 }, { status: 201, statusText: 'Created' });
    TestBed.tick();

    listRequest().flush(page(6));
    await fixture.whenStable();
    expect(createDialog().open).toBe(false);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.text).toBe('Quote created successfully!');
  });

  it('a failed create keeps the popup open and does not reload the list', async () => {
    await render('internal');
    await openAndSubmit('Robert Frost', 'Two roads diverged.');

    http.expectOne((req) => req.method === 'POST').flush('boom', { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();
    http.expectNone((req) => req.method === 'GET');
    expect(createDialog().open).toBe(true);
    expect(el.querySelector<HTMLInputElement>('#create-quote-author')!.value).toBe('Robert Frost');
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });
});
