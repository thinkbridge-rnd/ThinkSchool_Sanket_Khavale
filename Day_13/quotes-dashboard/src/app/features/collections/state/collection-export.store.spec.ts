/** CollectionExportStore with controlled HTTP and time. Answers are test inputs. */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AuthService, SessionEnd } from '../../../core/auth/auth.service';
import { CollectionOperationLock } from './collection-operation-lock';
import { CollectionSnapshotStorage, SavedExportJob } from './collection-snapshot.storage';
import {
  CollectionExportStore,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
} from './collection-export.store';
import { CollectionStore } from './collection.store';

const EXPORTS = '/api/collections/10/exports';
const JOB = '/api/jobs/job-1';
const DOWNLOAD = `${JOB}/download`;

describe('CollectionExportStore', () => {
  const userId = signal<number | null>(1);
  const sessionEnd = signal<SessionEnd | null>(null);
  let http: HttpTestingController;
  let store: CollectionExportStore;
  let collections: CollectionStore;
  let lock: CollectionOperationLock;
  let savedNames: string[];
  let revoke: ReturnType<typeof vi.fn>;

  const phase = () => store.state().phase;
  const message = () => (store.state() as { message?: string }).message;
  const snapshot = (id = 1) => TestBed.inject(CollectionSnapshotStorage).read(id);
  const wait = (ms: number) => vi.advanceTimersByTime(ms);
  const answer = (status: string, errorMessage: string | null = null) =>
    http.expectOne(JOB).flush({ jobId: 'job-1', collectionId: 10, status, errorMessage });
  const accept = () =>
    http
      .expectOne(EXPORTS)
      .flush({ jobId: 'job-1', status: 'Pending' }, { status: 202, statusText: 'Accepted' });
  const fail = (url: string, status: number) =>
    http
      .expectOne(url)
      .flush(url === DOWNLOAD ? new Blob() : null, { status, statusText: 'Error' });
  const changeUser = (id: number | null, end: SessionEnd | null = null) => {
    userId.set(id);
    sessionEnd.set(end);
    TestBed.tick();
  };

  /** Starts the app with a saved collection, like after a reload. */
  function start(exportJob: SavedExportJob | null = null, quoteIds = [5, 6]): void {
    const collection = {
      id: 10,
      name: 'Mine',
      ownerId: 1,
      items: quoteIds.map((quoteId) => ({ quoteId, addedAt: 'x' })),
    };
    sessionStorage.setItem(
      'quotes-explorer.collections.v1.1',
      JSON.stringify({ collection, quotes: {}, exportJob }),
    );
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { userId, sessionEnd } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    collections = TestBed.inject(CollectionStore);
    lock = TestBed.inject(CollectionOperationLock);
    store = TestBed.inject(CollectionExportStore);
    store.attach();
    TestBed.tick();
  }

  function complete(): void {
    store.requestExport();
    accept();
    wait(POLL_INTERVAL_MS);
    answer('Completed');
  }

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    userId.set(1);
    sessionEnd.set(null);
    savedNames = [];
    revoke = vi.fn();
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: revoke });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      savedNames.push(this.download);
    });
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  describe('from request to result', () => {
    it('Pending -> Processing -> Completed, then polling stops', () => {
      start();
      store.requestExport();
      expect(phase()).toBe('requesting');
      accept();
      expect(phase()).toBe('pending');
      expect(snapshot()?.exportJob).toEqual({ jobId: 'job-1', quoteIds: [5, 6], completed: false });

      wait(POLL_INTERVAL_MS);
      answer('Pending');
      expect(phase()).toBe('pending');
      wait(POLL_INTERVAL_MS);
      answer('Processing');
      expect(phase()).toBe('processing');
      wait(POLL_INTERVAL_MS);
      answer('Completed');
      expect(phase()).toBe('completed');
      expect(lock.operation()).toBeNull();
      expect(snapshot()?.exportJob?.completed).toBe(true);
      wait(POLL_TIMEOUT_MS * 2);
      http.expectNone(JOB);
      expect(phase()).toBe('completed');
    });

    it('Failed: shows the server’s message and allows a new export', () => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      answer('Failed', 'Export failed.');
      expect(store.state()).toEqual({ phase: 'failed', message: 'Export failed.' });
      expect(snapshot()?.exportJob).toBeNull();
      wait(POLL_TIMEOUT_MS);
      http.expectNone(JOB);
      expect(store.canExport()).toBe(true);
      store.requestExport();
      accept();
    });

    it('repeated clicks send one POST, before and after the answer', () => {
      start();
      store.requestExport();
      store.requestExport();
      accept();
      store.requestExport();
      http.expectNone(EXPORTS);
    });

    it('an empty collection is not exported', () => {
      start(null, []);
      expect(store.canExport()).toBe(false);
      store.requestExport();
    });

    it.each([
      [401, 'session has expired'],
      [403, 'not allowed'],
      [404, 'not found'],
      [503, 'queue is full'],
    ])('a refused request (HTTP %i) is shown and frees the lock', (status, text) => {
      start();
      store.requestExport();
      fail(EXPORTS, status);
      expect(phase()).toBe('failed');
      expect(message()).toContain(text);
      expect(lock.operation()).toBeNull();
      expect(store.canExport()).toBe(true);
    });
  });

  describe('polling', () => {
    it('never overlaps: the next request waits for the answer plus the interval', () => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      const slow = http.expectOne(JOB);
      wait(POLL_INTERVAL_MS * 10);
      http.expectNone(JOB);
      slow.flush({ status: 'Pending' });
      wait(POLL_INTERVAL_MS - 1);
      http.expectNone(JOB);
      wait(1);
      http.expectOne(JOB);
    });

    it('timeout: "Check again" follows the same job, without a new POST', () => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      const unanswered = http.expectOne(JOB);
      wait(POLL_TIMEOUT_MS);
      expect(unanswered.cancelled).toBe(true);
      expect(phase()).toBe('interrupted');
      expect(lock.operation()).toBe('export');
      expect(store.canExport()).toBe(false);
      store.requestExport();
      http.expectNone(EXPORTS);

      store.checkAgain();
      store.checkAgain();
      wait(0);
      answer('Completed');
      expect(phase()).toBe('completed');
    });

    it.each([500, 401, 403])('HTTP %i: interrupted, and the job is kept', (status) => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      fail(JOB, status);
      expect(phase()).toBe('interrupted');
      expect(snapshot()?.exportJob?.jobId).toBe('job-1');
      wait(POLL_TIMEOUT_MS);
      http.expectNone(JOB);
      expect(phase()).toBe('interrupted');
    });

    it('404 (the API restarted): the job is forgotten; only a click exports again', () => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      fail(JOB, 404);
      expect(phase()).toBe('expired');
      expect(snapshot()?.exportJob).toBeNull();
      wait(POLL_TIMEOUT_MS);
      http.expectNone(EXPORTS);
      expect(store.canExport()).toBe(true);
    });
  });

  describe('leaving and coming back', () => {
    it('leaving cancels the request and the timer; returning asks for the same job at once', () => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      const pending = http.expectOne(JOB);
      store.detach();
      expect(pending.cancelled).toBe(true);
      wait(POLL_TIMEOUT_MS);
      http.expectNone(JOB);

      store.attach();
      wait(0);
      answer('Completed');
      http.expectNone(EXPORTS);
      expect(phase()).toBe('completed');
    });

    it('leaving during the POST: it is not cancelled, the job id is saved, returning follows it', () => {
      start();
      store.requestExport();
      store.detach();
      const call = http.expectOne(EXPORTS);
      expect(call.cancelled).toBe(false);
      call.flush({ jobId: 'job-1', status: 'Pending' });
      expect(snapshot()?.exportJob?.jobId).toBe('job-1');
      wait(POLL_TIMEOUT_MS);
      http.expectNone(JOB);
      store.attach();
      wait(0);
      answer('Completed');
      expect(phase()).toBe('completed');
    });

    it('returning while the POST is still in flight sends nothing else', () => {
      start();
      store.requestExport();
      store.detach();
      store.attach();
      store.requestExport();
      accept();
      expect(phase()).toBe('pending');
    });

    it('reload with an unfinished job: locks editing and asks for its status, no POST', () => {
      start({ jobId: 'job-1', quoteIds: [5, 6], completed: false });
      expect(phase()).toBe('pending');
      expect(lock.operation()).toBe('export');
      collections.removeQuote(5);
      wait(0);
      answer('Processing');
      expect(phase()).toBe('processing');
    });

    it('reload with a finished job: download is offered without any request', () => {
      start({ jobId: 'job-1', quoteIds: [5, 6], completed: true });
      wait(POLL_TIMEOUT_MS);
      expect(phase()).toBe('completed');
      expect(lock.operation()).toBeNull();
    });
  });

  describe('other operations', () => {
    it('no export while a quote is being removed, and the other way round', () => {
      start();
      collections.removeQuote(5);
      expect(store.canExport()).toBe(false);
      store.requestExport();
      http.expectNone(EXPORTS);
      http.expectOne('/api/collections/10/items/5').flush(null);

      store.requestExport();
      collections.removeQuote(6);
      http.expectNone('/api/collections/10/items/6');
      accept();
      collections.removeQuote(6);
      http.expectNone('/api/collections/10/items/6');
    });

    it('a removed quote makes the finished file out of date', () => {
      start();
      complete();
      expect(store.outOfDate()).toBe(false);
      collections.removeQuote(5);
      http.expectOne('/api/collections/10/items/5').flush(null);
      expect(store.outOfDate()).toBe(true);
      expect(phase()).toBe('completed');
    });

    it('swapping one quote for another is noticed, although the count is the same', () => {
      start({ jobId: 'job-1', quoteIds: [5, 7], completed: true });
      expect(store.outOfDate()).toBe(true);
    });

    it('a new collection must wait until the export POST is answered and the job is saved', () => {
      start();
      store.requestExport();
      expect(store.canStartNew()).toBe(false);
      store.startNewCollection();
      expect(collections.collection()?.id).toBe(10);
      expect(phase()).toBe('requesting');

      accept();
      expect(snapshot()?.exportJob?.jobId).toBe('job-1');
      expect(store.canStartNew()).toBe(true);
      wait(POLL_INTERVAL_MS);
      const poll = http.expectOne(JOB);
      store.startNewCollection();
      expect(poll.cancelled).toBe(true);
      expect(collections.collection()).toBeNull();
      expect(phase()).toBe('idle');
      expect(lock.operation()).toBeNull();
      expect(snapshot()).toBeNull();
    });

    it('exporting again after a finished export blocks a new collection too', () => {
      start();
      complete();
      store.requestExport();
      expect(store.canStartNew()).toBe(false);
      accept();
    });

    it('a new collection must also wait for a running removal', () => {
      start();
      collections.removeQuote(5);
      store.startNewCollection();
      expect(collections.collection()).not.toBeNull();
      http.expectOne('/api/collections/10/items/5').flush(null);
      expect(store.canStartNew()).toBe(true);
    });
  });

  describe('sign-in changes', () => {
    it.each<[string, number | null, SessionEnd | null]>([
      ['sign-out', null, 'signed-out'],
      ['expiry', null, 'expired'],
      ['another user', 2, null],
    ])('%s stops polling and hides the export', (_name, id, end) => {
      start();
      store.requestExport();
      accept();
      wait(POLL_INTERVAL_MS);
      const poll = http.expectOne(JOB);
      changeUser(id, end);
      expect(poll.cancelled).toBe(true);
      wait(POLL_TIMEOUT_MS);
      http.expectNone(JOB);
      expect(phase()).toBe('idle');
      expect(lock.operation()).toBeNull();
      expect(snapshot() === null).toBe(end === 'signed-out');
    });

    it('the same user after an expiry continues the same job', () => {
      start();
      store.requestExport();
      accept();
      changeUser(null, 'expired');
      changeUser(1);
      wait(0);
      answer('Completed');
      expect(phase()).toBe('completed');
      http.expectNone(EXPORTS);
    });

    it('expiry during the POST: the job id is saved for that user, not shown to another', () => {
      start();
      store.requestExport();
      changeUser(null, 'expired');
      changeUser(2);
      accept();
      expect(phase()).toBe('idle');
      expect(snapshot(2)).toBeNull();
      expect(snapshot(1)?.exportJob?.jobId).toBe('job-1');

      changeUser(null, 'expired');
      changeUser(1);
      wait(0);
      answer('Completed');
      expect(phase()).toBe('completed');
    });

    it('expiry during the POST, same user back before the answer: the job is followed', () => {
      start();
      store.requestExport();
      changeUser(null, 'expired');
      changeUser(1);
      accept();
      wait(0);
      answer('Completed');
      expect(phase()).toBe('completed');
    });

    it('sign-out during the POST: the late answer brings nothing back', () => {
      start();
      store.requestExport();
      changeUser(null, 'signed-out');
      accept();
      expect(snapshot()).toBeNull();
      expect(phase()).toBe('idle');
    });
  });

  describe('download', () => {
    const file = (disposition?: string) =>
      http.expectOne(DOWNLOAD).flush(new Blob(['csv']), {
        headers: disposition ? { 'Content-Disposition': disposition } : {},
      });

    beforeEach(() => {
      start();
      complete();
    });

    it('saves the file under the server’s name and revokes the object URL', () => {
      store.download();
      store.download(); // one request
      expect(store.downloading()).toBe(true);
      expect(store.canExport()).toBe(false);
      file('attachment; filename="from-server.csv"');
      expect(savedNames).toEqual(['from-server.csv']);
      expect(store.downloading()).toBe(false);
      wait(0);
      expect(revoke).toHaveBeenCalledOnce();
    });

    it('without a name in the header: the fallback', () => {
      store.download();
      file();
      expect(savedNames).toEqual(['collection-10-export.csv']);
    });

    it('a file that cannot be saved: a message, and the URL is revoked', () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
        throw new Error('blocked');
      });
      store.download();
      file();
      expect(store.downloadError()).toContain('could not be saved');
      expect(store.downloading()).toBe(false);
      wait(0);
      expect(revoke).toHaveBeenCalledOnce();
    });

    it.each([404, 410])('HTTP %i: the file is gone, a new export is offered', (status) => {
      store.download();
      fail(DOWNLOAD, status);
      expect(phase()).toBe('expired');
      expect(store.canExport()).toBe(true);
    });

    it('409: follows the job again', () => {
      store.download();
      fail(DOWNLOAD, 409);
      expect(phase()).toBe('pending');
      expect(lock.operation()).toBe('export');
      wait(POLL_INTERVAL_MS);
      answer('Completed');
      expect(phase()).toBe('completed');
    });

    it('HTTP 500: a message, and the download can be tried again', () => {
      store.download();
      fail(DOWNLOAD, 500);
      expect(phase()).toBe('completed');
      expect(store.downloadError()).toContain('HTTP 500');
      store.download();
      expect(store.downloadError()).toBeNull();
      file();
      expect(savedNames).toHaveLength(1);
    });

    it('sign-out during the download: cancelled, nothing is saved', () => {
      store.download();
      const call = http.expectOne(DOWNLOAD);
      changeUser(null, 'signed-out');
      expect(call.cancelled).toBe(true);
      expect(savedNames).toEqual([]);
    });

    it('a file that arrives right after a user change is not saved', () => {
      store.download();
      userId.set(2); // effects have not run yet
      file();
      expect(savedNames).toEqual([]);
    });
  });
});
