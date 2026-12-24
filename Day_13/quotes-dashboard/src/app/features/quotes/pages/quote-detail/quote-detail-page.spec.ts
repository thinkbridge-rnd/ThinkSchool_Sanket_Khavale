/**
 * QuoteDetailPage on the app's real routes (guard included), signed in, with controlled
 * HTTP. The quotes flushed here are test inputs, not backend data.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../../../../app.routes';
import { AuthService } from '../../../../core/auth/auth.service';
import { QuoteResponse } from '../../../../core/models/quote.models';
import { QuoteDetailStore } from '../../state/quote-detail.store';
import { QuoteDetailPage } from './quote-detail-page';

const inputQuote = (id: number): QuoteResponse => ({
  id,
  author: `Test input author ${id}`,
  text: `Test input text ${id}`,
  likeCount: id,
  isLikedByCurrentUser: false,
});

describe('QuoteDetailPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  const page = () => harness.routeNativeElement!;
  const text = () => page().textContent ?? '';
  const open = (id: string | number) => harness.navigateByUrl(`/quotes/${id}`, QuoteDetailPage);

  beforeEach(async () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const login = TestBed.inject(AuthService).login('reader@example.com', 'password');
    http
      .expectOne('/api/auth/login')
      .flush({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 });
    await login;
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
    sessionStorage.clear();
  });

  it('valid id: loading, then the quote with its likes; focus on the heading', async () => {
    await open(7);
    expect(page().querySelector('[role="status"]')?.textContent).toContain('Loading quote details…');
    expect(document.activeElement).toBe(page().querySelector('h1'));

    http.expectOne('/api/quotes/7').flush({ ...inputQuote(7), isLikedByCurrentUser: true });
    harness.detectChanges();
    expect(page().querySelector('.quote-page__text')?.textContent).toContain('Test input text 7');
    expect(page().querySelector('.quote-page__author')?.textContent).toContain('Test input author 7');
    expect(text()).toContain('#7');
    expect(page().querySelector('.quote-page__likes')?.textContent?.trim()).toBe('7 likes');
    expect(page().querySelector('.quote-page__liked')?.textContent?.trim()).toBe('You like this quote');
  });

  it.each(['abc', '0', '-1', '1.5', '1e3', '12abc', '%20', '99999999999999999999'])(
    'invalid id "%s": says so, sends nothing, and offers the way back',
    async (id) => {
      await open(id);
      expect(page().querySelector('[role="alert"]')?.textContent).toContain('Invalid quote ID');
      expect(page().querySelector('.quote-page__back')?.getAttribute('href')).toBe('/');
      // http.verify() in afterEach proves that no request was made.
    },
  );

  it('404: not found, no Retry', async () => {
    await open(999);
    http.expectOne('/api/quotes/999').flush(null, { status: 404, statusText: 'Not Found' });
    harness.detectChanges();
    expect(text()).toContain('Quote not found');
    expect(page().querySelector('button')).toBeNull();
  });

  it('server error, then network error: each has its own message; Retry recovers', async () => {
    const retry = () => {
      page().querySelector('button')!.click();
      harness.detectChanges();
    };

    await open(3);
    http.expectOne('/api/quotes/3').flush(null, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    expect(page().querySelector('[role="alert"]')?.textContent).toContain('HTTP 500');

    retry();
    http.expectOne('/api/quotes/3').error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(page().querySelector('[role="alert"]')?.textContent).toContain('Cannot reach the server');

    retry();
    http.expectOne('/api/quotes/3').flush(inputQuote(3));
    harness.detectChanges();
    expect(text()).toContain('Test input text 3');
  });

  it('another id while the first is loading: the first request is cancelled, the second is shown', async () => {
    const first = await open(1);
    const pending = http.expectOne('/api/quotes/1');

    const second = await open(2);
    expect(second).toBe(first); // same component: the id is followed, not read once
    expect(pending.cancelled).toBe(true);
    http.expectOne('/api/quotes/2').flush(inputQuote(2));
    harness.detectChanges();
    expect(text()).toContain('Test input text 2');

    await open(1);
    expect(text()).not.toContain('Test input text 2'); // the old quote is gone while loading
    http.expectOne('/api/quotes/1').flush(inputQuote(1));
    harness.detectChanges();
    expect(text()).toContain('Test input text 1');
  });

  it('valid -> invalid -> the same valid id: no leftover quote, and it loads again', async () => {
    await open(5);
    http.expectOne('/api/quotes/5').flush(inputQuote(5));
    await open('abc');
    expect(text()).toContain('Invalid quote ID');
    expect(text()).not.toContain('Test input text 5');
    await open(5);
    http.expectOne('/api/quotes/5').flush(inputQuote(5));
    harness.detectChanges();
    expect(text()).toContain('Test input text 5');
  });

  it('"Back to dashboard" opens the dashboard and clears the selected quote', async () => {
    await open(5);
    const pending = http.expectOne('/api/quotes/5');

    page().querySelector<HTMLAnchorElement>('.quote-page__back')!.click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/'));
    harness.detectChanges();
    expect(page().querySelector('#dashboard-title')).not.toBeNull();
    expect(TestBed.inject(QuoteDetailStore).selectedId()).toBeNull();
    expect(pending.cancelled).toBe(true);
    http.match((request) => request.url === '/api/quotes'); // the dashboard's own list request
  });
});
