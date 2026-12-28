/**
 * CollectionsPage on the app's real routes, with the real stores and AuthService, a test
 * token and controlled HTTP. Only Date and timers are faked where polling is involved.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { testTokens } from '../../../../../testing/test-jwt';
import { routes } from '../../../../app.routes';
import { AuthService } from '../../../../core/auth/auth.service';
import { POLL_INTERVAL_MS } from '../../state/collection-export.store';
import { CollectionsPage } from './collections-page';

const JOB = '/api/jobs/job-1';
const collection = (...quoteIds: number[]) => ({
  id: 10,
  name: 'Stoics',
  ownerId: 1,
  items: quoteIds.map((quoteId) => ({ quoteId, addedAt: 'x' })),
});

describe('CollectionsPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let auth: AuthService;

  const page = () => harness.routeNativeElement!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    page().querySelector<T>(selector);
  const removeButtons = () =>
    Array.from(page().querySelectorAll<HTMLButtonElement>('.contents__remove'));
  const settle = () => harness.fixture.whenStable();
  const click = async (selector: string) => {
    find(selector)!.click();
    await settle();
  };

  async function signIn(sub: string): Promise<void> {
    const login = auth.login('user@example.com', 'password');
    http.expectOne('/api/auth/login').flush(testTokens(sub));
    await login;
  }

  async function open(): Promise<void> {
    await harness.navigateByUrl('/collections', CollectionsPage);
    await settle();
  }

  async function flushQuotes(): Promise<void> {
    http.expectOne('/api/quotes?page=1&size=10').flush({
      items: [1, 2, 3].map((id) => ({
        id,
        author: `Author ${id}`,
        text: `Text ${id}`,
        likeCount: 0,
        isLikedByCurrentUser: false,
      })),
      page: 1,
      size: 10,
      totalCount: 3,
    });
    await settle();
  }

  async function createCollection(): Promise<void> {
    const input = find<HTMLInputElement>('#collection-name')!;
    input.value = 'Stoics';
    input.dispatchEvent(new Event('input'));
    find('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    http.expectOne('/api/collections').flush(collection());
    await settle();
    await flushQuotes();
  }

  async function addQuotes(...ids: number[]): Promise<void> {
    for (const [index, id] of ids.entries()) {
      page().querySelectorAll<HTMLButtonElement>('.picker__add')[id - 1].click();
      http.expectOne('/api/collections/10/items').flush(collection(...ids.slice(0, index + 1)));
      await settle();
    }
  }

  beforeEach(async () => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
    sessionStorage.clear();
  });

  it('create, add, export and see it completed', async () => {
    await signIn('1');
    await open();
    expect(document.activeElement).toBe(find('h1'));
    await createCollection();
    expect(document.activeElement?.textContent).toContain('Stoics'); // the form is gone
    expect(find('.contents')?.textContent).toContain('This collection is empty');
    expect(find('.export__request')?.getAttribute('aria-disabled')).toBe('true');

    await addQuotes(1, 2);
    expect(find('.contents')?.textContent).toContain('Text 1');
    expect(find('.collections__count')?.textContent).toContain('2 of 50');

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    find('.export__request')!.click();
    harness.detectChanges();
    expect(find('.new-collection__start')).toHaveProperty('disabled', true); // POST in flight
    http.expectOne('/api/collections/10/exports').flush({ jobId: 'job-1', status: 'Pending' });
    harness.detectChanges();
    expect(find('app-export-panel [role="status"]')?.textContent).toContain('Pending');
    expect(find('.collections__locked')).not.toBeNull();
    expect(removeButtons()[0].getAttribute('aria-disabled')).toBe('true');
    expect(find('.new-collection__start')).toHaveProperty('disabled', false);

    for (const status of ['Processing', 'Completed']) {
      vi.advanceTimersByTime(POLL_INTERVAL_MS);
      http.expectOne(JOB).flush({ status });
      harness.detectChanges();
      expect(find('app-export-panel [role="status"]')?.textContent).toContain(status);
    }
    expect(find('.export__download')).not.toBeNull();
    expect(find('.collections__locked')).toBeNull();
  });

  it('remove: after the 204 the focus goes to the next quote, then to the heading', async () => {
    await signIn('1');
    await open();
    await createCollection();
    await addQuotes(1, 2);

    removeButtons()[0].click();
    await settle();
    expect(removeButtons()).toHaveLength(2);
    http.expectOne('/api/collections/10/items/1').flush(null);
    await settle();
    expect(removeButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(removeButtons()[0]);

    removeButtons()[0].click();
    http.expectOne('/api/collections/10/items/2').flush(null);
    await settle();
    expect(document.activeElement).toBe(find('#collection-heading'));
  });

  it('remove refused: the quote stays, with the message next to it', async () => {
    await signIn('1');
    await open();
    await createCollection();
    await addQuotes(1);
    removeButtons()[0].click();
    http
      .expectOne('/api/collections/10/items/1')
      .flush({ detail: 'Quote not found in the collection.' }, { status: 400, statusText: 'Bad' });
    await settle();
    expect(find('.contents__item [role="alert"]')?.textContent).toContain('Quote not found');
  });

  it('leaving the page stops polling; returning continues the same job', async () => {
    await signIn('1');
    await open();
    await createCollection();
    await addQuotes(1);
    find('.export__request')!.click();
    http.expectOne('/api/collections/10/exports').flush({ jobId: 'job-1', status: 'Pending' });
    await vi.waitFor(() => expect(http.match(JOB).length).toBe(1), POLL_INTERVAL_MS * 3);

    await harness.navigateByUrl('/login');
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS + 200));
    http.expectNone(JOB);

    await open();
    await flushQuotes();
    await vi.waitFor(() => http.expectOne(JOB).flush({ status: 'Completed' }));
    await settle();
    expect(find('.export__download')).not.toBeNull();
    http.expectNone('/api/collections/10/exports');
  });

  it('a new collection needs a confirmation, which can be refused', async () => {
    await signIn('1');
    await open();
    await createCollection();
    await click('.new-collection__start');
    expect(page().textContent).toContain('cannot open “Stoics” again');
    await click('.new-collection__cancel');
    expect(find('.new-collection__confirm')).toBeNull();
    await click('.new-collection__start');
    await click('.new-collection__confirm');
    expect(find('#collection-name')).not.toBeNull();
    expect(document.activeElement).toBe(find('h1'));
  });

  it('session expired while open: the data is hidden and a login link leads back', async () => {
    await signIn('1');
    await open();
    await createCollection();
    const refresh = auth.refreshAccessToken().catch(() => undefined);
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
    await refresh;
    await settle();
    expect(page().textContent).not.toContain('Stoics');
    expect(find('.collections__signed-out a')?.getAttribute('href')).toBe(
      '/login?returnUrl=%2Fcollections',
    );
    expect(TestBed.inject(Router).url).toBe('/collections');
  });

  it('an account without a numeric user id: explains it and requests nothing', async () => {
    await signIn('not-a-number');
    await open();
    expect(page().textContent).toContain('not available for this account');
    expect(find('form')).toBeNull();
  });
});
