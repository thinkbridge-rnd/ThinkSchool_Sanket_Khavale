/**
 * Dashboard -> quote detail links and the page-size selector, with controlled HTTP, so
 * these run without the backend. The quotes are test inputs, not backend data.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../../../../app.routes';
import { AuthService } from '../../../../core/auth/auth.service';
import { QuotePageResponse } from '../../../../core/models/quote.models';
import { DashboardPage } from './dashboard-page';

const inputPage = (page: number, size: number): QuotePageResponse => ({
  items: [11, 22].map((id) => ({
    id,
    author: `Test input author ${id}`,
    text: `Test input text ${id}`,
    likeCount: 0,
    isLikedByCurrentUser: false,
  })),
  page,
  size,
  totalCount: 120,
});

describe('DashboardPage navigation (controlled HTTP)', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  const page = () => harness.routeNativeElement!;
  const sizeSelect = () => page().querySelector<HTMLElement>('#page-size')!;
  const status = () => page().querySelector('.pagination__status')?.textContent?.replace(/\s+/g, ' ').trim();

  /** Answers the pending list request, after checking which page and size it asked for. */
  function answerList(pageNumber: number, size: number): void {
    const request = http.expectOne((r) => r.url === '/api/quotes');
    expect(request.request.params.get('page')).toBe(String(pageNumber));
    expect(request.request.params.get('size')).toBe(String(size));
    request.flush(inputPage(pageNumber, size));
    harness.detectChanges();
  }

  beforeEach(async () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => sessionStorage.clear());

  it('each card links to its own quote; signed in, clicking one opens that quote', async () => {
    const login = TestBed.inject(AuthService).login('reader@example.com', 'password');
    http
      .expectOne('/api/auth/login')
      .flush({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 });
    await login;
    await harness.navigateByUrl('/', DashboardPage);
    answerList(1, 20);

    const links = Array.from(page().querySelectorAll<HTMLAnchorElement>('a.quote-card__details'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/quotes/11', '/quotes/22']);
    expect(page().querySelectorAll('button.quote-card__like')).toHaveLength(2);

    links[1].click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/quotes/22'));
    harness.detectChanges();
    http.expectOne('/api/quotes/22');
  });

  it('page size: starts at 20; a new size reloads from page 1; Next keeps the size', async () => {
    await harness.navigateByUrl('/', DashboardPage);
    answerList(1, 20);
    expect(sizeSelect().textContent?.trim()).toBe('20');
    expect(status()).toBe('Page 1 of 6');

    page().querySelector<HTMLButtonElement>('.pagination__next')!.click();
    harness.detectChanges();
    answerList(2, 20);

    sizeSelect().click();
    harness.detectChanges();
    page().querySelector<HTMLElement>('#page-size-option-50')!.click();
    harness.detectChanges();
    answerList(1, 50);
    expect(sizeSelect().textContent?.trim()).toBe('50');
    expect(status()).toBe('Page 1 of 3');

    page().querySelector<HTMLButtonElement>('.pagination__next')!.click();
    harness.detectChanges();
    answerList(2, 50);
    expect(status()).toBe('Page 2 of 3');
  });
});
