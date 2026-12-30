/**
 * CollectionSnapshotStorage with the real AuthService and controlled HTTP: which sign-in
 * changes delete a snapshot, and which user ids are accepted.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { APP_BOOTSTRAP_LISTENER, ComponentRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { testJwt, testTokens } from '../../../../testing/test-jwt';
import { appConfig } from '../../../app.config';
import { AuthService } from '../../../core/auth/auth.service';
import { readUserIdClaim } from '../../../core/auth/jwt-claims';
import { RefreshTokenStorage } from '../../../core/auth/refresh-token-storage';
import { CollectionSnapshot, CollectionSnapshotStorage } from './collection-snapshot.storage';
import { CollectionStore } from './collection.store';

const key = (userId: number) => `quotes-explorer.collections.v1.${userId}`;
const snapshotOf = (ownerId: number): CollectionSnapshot => ({
  collection: {
    id: ownerId * 10,
    name: `Collection of ${ownerId}`,
    ownerId,
    items: [{ quoteId: 5, addedAt: '2026-01-01T00:00:00Z' }],
  },
  quotes: { 5: { author: 'A', text: 'T' } },
  exportJob: { jobId: 'job', quoteIds: [5], completed: false },
});

describe('CollectionSnapshotStorage', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  let storage: CollectionSnapshotStorage;

  async function signIn(sub: unknown): Promise<void> {
    const login = auth.login('user@example.com', 'password');
    http.expectOne('/api/auth/login').flush(testTokens(sub));
    await login;
    TestBed.tick();
  }

  async function signOut(): Promise<void> {
    const logout = auth.logout();
    http.expectOne('/api/auth/logout').flush(null);
    await logout;
    TestBed.tick();
  }

  async function expire(): Promise<void> {
    const refresh = auth.refreshAccessToken().catch(() => undefined);
    http.expectOne('/api/auth/refresh').flush(null, { status: 401, statusText: 'Unauthorized' });
    await refresh;
    TestBed.tick();
  }

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    storage = TestBed.inject(CollectionSnapshotStorage);
    TestBed.tick();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  describe('reading and writing', () => {
    it('keeps one snapshot per user id', () => {
      storage.write(1, snapshotOf(1));
      storage.write(2, snapshotOf(2));
      expect(storage.read(1)).toEqual(snapshotOf(1));
      expect(storage.read(2)).toEqual(snapshotOf(2));
      storage.remove(1);
      expect(storage.read(1)).toBeNull();
      expect(storage.read(2)).toEqual(snapshotOf(2));
    });

    it('a snapshot with another owner is not used, and is deleted', () => {
      sessionStorage.setItem(key(1), JSON.stringify(snapshotOf(2)));
      expect(storage.read(1)).toBeNull();
      expect(sessionStorage.getItem(key(1))).toBeNull();
    });

    it.each([
      ['not JSON', '{'],
      ['null', 'null'],
      ['no collection', '{"quotes":{},"exportJob":null}'],
      [
        'items without ids',
        JSON.stringify({
          ...snapshotOf(1),
          collection: { id: 1, name: 'x', ownerId: 1, items: [{}] },
        }),
      ],
      ['broken quote', JSON.stringify({ ...snapshotOf(1), quotes: { 5: { author: 1 } } })],
      ['broken job', JSON.stringify({ ...snapshotOf(1), exportJob: { jobId: 7 } })],
    ])('unusable data is deleted: %s', (_name, stored) => {
      sessionStorage.setItem(key(1), stored);
      expect(storage.read(1)).toBeNull();
      expect(sessionStorage.getItem(key(1))).toBeNull();
    });

    it('storage that throws: nothing fails', () => {
      const fail = () => {
        throw new DOMException('blocked');
      };
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail);
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(fail);
      expect(() => storage.write(1, snapshotOf(1))).not.toThrow();
      expect(storage.read(1)).toBeNull();
    });
  });

  describe('sign-in changes', () => {
    it('session restore: nothing is deleted while it runs, and the collection comes back', async () => {
      storage.write(1, snapshotOf(1));
      TestBed.inject(RefreshTokenStorage).write('stored');
      const restore = auth.restoreSession();
      TestBed.tick();
      expect(auth.restoring()).toBe(true);
      expect(storage.read(1)).not.toBeNull();

      http.expectOne('/api/auth/refresh').flush(testTokens('1'));
      await restore;
      TestBed.tick();
      expect(TestBed.inject(CollectionStore).collection()?.id).toBe(10);
    });

    it.each([
      ['rejected', 401],
      ['a server error', 500],
    ])('session restore ends with %s: nothing is deleted', async (_name, status) => {
      storage.write(1, snapshotOf(1));
      TestBed.inject(RefreshTokenStorage).write('stored');
      const restore = auth.restoreSession();
      http.expectOne('/api/auth/refresh').flush(null, { status, statusText: 'Error' });
      await restore;
      TestBed.tick();
      expect(auth.userId()).toBeNull();
      expect(storage.read(1)).not.toBeNull();
    });

    it('expiry: hidden at once but kept, and back after the same user signs in', async () => {
      await signIn('1');
      const store = TestBed.inject(CollectionStore);
      storage.write(1, snapshotOf(1));
      await expire();
      expect(auth.sessionEnd()).toBe('expired');
      expect(store.collection()).toBeNull();
      expect(storage.read(1)).not.toBeNull();

      await signIn('1');
      expect(auth.sessionEnd()).toBeNull();
      expect(store.collection()?.id).toBe(10);
    });

    it('explicit sign-out: deletes that user’s snapshot only', async () => {
      storage.write(2, snapshotOf(2));
      await signIn('1');
      storage.write(1, snapshotOf(1));
      await signOut();
      expect(auth.sessionEnd()).toBe('signed-out');
      expect(storage.read(1)).toBeNull();
      expect(storage.read(2)).not.toBeNull();
    });

    it('sign-out still deletes it after a token refresh', async () => {
      await signIn('1');
      storage.write(1, snapshotOf(1));
      const refresh = auth.refreshAccessToken();
      http.expectOne('/api/auth/refresh').flush(testTokens('1'));
      await refresh;
      TestBed.tick();
      expect(storage.read(1)).not.toBeNull();
      await signOut();
      expect(storage.read(1)).toBeNull();
    });

    it('another user after an expiry: sees only their own data; the first user’s is kept', async () => {
      await signIn('1');
      const store = TestBed.inject(CollectionStore);
      storage.write(1, snapshotOf(1));
      storage.write(2, snapshotOf(2));
      await expire();
      await signIn('2');
      expect(store.collection()?.ownerId).toBe(2);
      expect(storage.read(1)).toEqual(snapshotOf(1));
      await signOut();
      expect(storage.read(1)).toEqual(snapshotOf(1));
      expect(storage.read(2)).toBeNull();
    });
  });

  it('app.config.ts starts it with the app: sign-out works without opening the page', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    // What Angular does after bootstrap. The router's own listener ignores this fake component.
    TestBed.inject(APP_BOOTSTRAP_LISTENER).forEach((run) => run({} as ComponentRef<unknown>));

    sessionStorage.setItem(key(1), JSON.stringify(snapshotOf(1)));
    const login = auth.login('user@example.com', 'password');
    http.expectOne((request) => request.url.endsWith('/api/auth/login')).flush(testTokens('1'));
    await login;
    TestBed.tick();
    expect(sessionStorage.getItem(key(1))).not.toBeNull();

    const logout = auth.logout();
    http.expectOne((request) => request.url.endsWith('/api/auth/logout')).flush(null);
    await logout;
    TestBed.tick();
    expect(sessionStorage.getItem(key(1))).toBeNull();
  });

  describe('user id from the `sub` claim', () => {
    it.each([
      ['1', 1],
      ['42', 42],
      ['2147483647', 2_147_483_647],
    ])('accepts "%s"', (sub, id) => expect(readUserIdClaim(testJwt({ sub }))).toBe(id));

    it.each([
      '',
      '0',
      '-1',
      '1.5',
      '007',
      '1e3',
      ' 1',
      '1 ',
      'abc',
      '2147483648',
      '99999999999',
      7,
      null,
      undefined,
      {},
    ])('refuses %j', (sub) => expect(readUserIdClaim(testJwt({ sub }))).toBeNull());

    it.each(['', 'not-a-jwt', 'a.b.c'])('refuses the token %j', (token) =>
      expect(readUserIdClaim(token)).toBeNull(),
    );

    it('an unsupported id: signed in, but without a user id', async () => {
      await signIn('some-guid');
      expect(auth.isAuthenticated()).toBe(true);
      expect(auth.userId()).toBeNull();
    });
  });
});
