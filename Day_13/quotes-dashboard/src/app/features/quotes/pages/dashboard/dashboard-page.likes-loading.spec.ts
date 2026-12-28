/**
 * Dashboard loading states and like/unlike messages, with controlled HTTP so responses
 * can be delayed and failed. The quotes are test inputs, not backend data.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AuthService } from '../../../../core/auth/auth.service';
import { ToastService } from '../../../../core/layout/toast/toast.service';
import { QuotePageResponse } from '../../../../core/models/quote.models';
import { QuotesStore } from '../../state/quotes.store';
import { DashboardPage } from './dashboard-page';

const inputPage = (size = 20): QuotePageResponse => ({
  items: [1, 2].map((id) => ({
    id,
    author: `Test input author ${id}`,
    text: `Test input text ${id}`,
    likeCount: 3,
    isLikedByCurrentUser: id === 2,
  })),
  page: 1,
  size,
  totalCount: 120,
});

describe('DashboardPage loading and likes (controlled HTTP)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<DashboardPage>;
  let el: HTMLElement;

  const counts = () =>
    Array.from(el.querySelectorAll('.stat-card__value')).map((value) => value.textContent?.replace(/\s+/g, ' ').trim());
  const shimmers = () => el.querySelectorAll('.stat-card__shimmer').length;
  const skeletons = () => el.querySelectorAll('.skeleton-card').length;
  const cards = () => Array.from(el.querySelectorAll<HTMLElement>('app-quote-card'));
  const listRequest = () => http.expectOne((r) => r.url === '/api/quotes');
  const render = () => {
    TestBed.tick();
    fixture.detectChanges();
  };
  /** Lets promise callbacks in the store run, then renders. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    render();
  };

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    sessionStorage.clear();
  });

  function create(): void {
    fixture = TestBed.createComponent(DashboardPage);
    el = fixture.nativeElement as HTMLElement;
    render();
  }

  describe('loading', () => {
    it('delayed first response: a page of skeleton cards until it arrives, then the quotes', async () => {
      create();
      const request = listRequest();
      await new Promise((resolve) => setTimeout(resolve, 50));
      render();
      expect(skeletons()).toBe(20);
      expect(el.querySelector('app-quote-list [role="status"]')?.textContent).toContain('Loading quotes…');
      expect(cards()).toHaveLength(0);
      expect(shimmers()).toBe(4);
      expect(counts()).toEqual(['Loading', 'Loading', 'Loading', 'Loading']);

      request.flush(inputPage());
      render();
      expect(shimmers()).toBe(0);
      expect(counts()).toEqual(['120', '2', '2', '6']);
      expect(skeletons()).toBe(0);
      expect(cards()).toHaveLength(2);
      expect(el.querySelector('.quote-list--loaded')).not.toBeNull();
    });

    it('reload and a new page size show skeletons again, and the pagination bar stays', () => {
      create();
      listRequest().flush(inputPage());
      render();
      const store = TestBed.inject(QuotesStore);

      store.reload();
      render();
      expect(skeletons()).toBe(20);
      expect(el.querySelector('.pagination')).not.toBeNull();
      listRequest().flush(inputPage());

      store.setPageSize(10);
      render();
      expect(skeletons()).toBe(10);
      listRequest().flush(inputPage(10));
      render();
      expect(cards()).toHaveLength(2);
    });

    it('failure replaces the skeletons with the error; Retry shows them again', () => {
      create();
      listRequest().flush(null, { status: 500, statusText: 'Server Error' });
      render();
      expect(skeletons()).toBe(0);
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('HTTP 500');
      expect(shimmers()).toBe(0); // no endless animation: a dash instead
      expect(counts()[0]).toContain('Not loaded yet');

      el.querySelector<HTMLButtonElement>('app-state-message button')!.click();
      render();
      expect(skeletons()).toBe(20);
      expect(shimmers()).toBe(4);
      listRequest().flush(inputPage());
      render();
      expect(cards()).toHaveLength(2);
      expect(counts()[0]).toBe('120');
    });
  });

  describe('likes', () => {
    const toastText = () => TestBed.inject(ToastService).toasts().at(-1)?.text;
    const likeButton = (index: number) => cards()[index].querySelector<HTMLButtonElement>('.quote-card__like')!;
    const feedback = (index: number) => cards()[index].querySelector('.quote-card__feedback');
    const likes = (index: number) => cards()[index].querySelector('.quote-card__likes')?.textContent?.trim();

    beforeEach(async () => {
      const login = TestBed.inject(AuthService).login('reader@example.com', 'password');
      http
        .expectOne('/api/auth/login')
        .flush({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 900 });
      await login;
      create();
      listRequest().flush(inputPage());
      render();
    });

    it.each([
      ['Like', 0, 'PUT', 'Quote liked successfully.', true, 'Unlike', 'success'],
      ['Unlike', 1, 'DELETE', 'Like removed successfully.', false, 'Like', 'info'],
    ])('%s: toast only after both server answers; no message on the card', async (_n, index, method, message, liked, next, variant) => {
      const id = index + 1;
      likeButton(index).click();
      render();
      expect(toastText()).toBeUndefined();

      const action = http.expectOne(`/api/quotes/${id}/like`);
      expect(action.request.method).toBe(method);
      action.flush({ message });
      await settle();
      expect(toastText()).toBeUndefined(); // the new count is not known yet

      http.expectOne(`/api/quotes/${id}/like-status`).flush({ likeCount: 41, isLikedByCurrentUser: liked });
      await settle();
      expect(toastText()).toBe(message);
      expect(TestBed.inject(ToastService).toasts().at(-1)?.variant).toBe(variant);
      expect(feedback(index)).toBeNull();
      expect(likes(index)).toBe('41 likes'); // the server's count, not 3 +/- 1
      expect(likeButton(index).textContent?.trim()).toBe(next);
    });

    it.each([401, 403, 404, 500, 0])('failed like (status %i): error on the card, no toast, count unchanged', async (status) => {
      likeButton(0).click();
      const request = http.expectOne('/api/quotes/1/like');
      if (status === 0) {
        request.error(new ProgressEvent('error'));
      } else {
        request.flush(null, { status, statusText: 'Failed' });
      }
      await settle();
      expect(feedback(0)?.getAttribute('role')).toBe('alert');
      expect(toastText()).toBeUndefined();
      expect(likes(0)).toBe('3 likes');
      expect(likeButton(0).textContent?.trim()).toBe('Like');
    });

    it('saved, but the new count could not be loaded: the card warning stays, no toast', async () => {
      likeButton(0).click();
      http.expectOne('/api/quotes/1/like').flush({ message: 'Quote liked successfully.' });
      await settle();
      http.expectOne('/api/quotes/1/like-status').flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      expect(feedback(0)?.classList.contains('alert--warning')).toBe(true);
      expect(toastText()).toBeUndefined();
      expect(likes(0)).toBe('3 likes');
    });
  });
});
