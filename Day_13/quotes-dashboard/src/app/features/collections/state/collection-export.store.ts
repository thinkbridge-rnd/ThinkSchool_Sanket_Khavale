import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, linkedSignal, untracked } from '@angular/core';
import { Subscription, defer, repeat, switchMap, takeUntil, takeWhile, timer } from 'rxjs';

import { AuthService } from '../../../core/auth/auth.service';
import { CollectionExportJobResponse } from '../../../core/models/collection.models';
import { EXPORT_LOST_MESSAGE, collectionErrorMessage } from '../collection-error-messages';
import { fileNameFrom, saveFile } from '../save-file';
import { CollectionsApiService } from '../services/collections-api.service';
import { CollectionOperationLock, OperationToken } from './collection-operation-lock';
import { SavedExportJob } from './collection-snapshot.storage';
import { CollectionStore } from './collection.store';

/** Time between an answer and the next status request. */
export const POLL_INTERVAL_MS = 1000;
/** Polling stops after this; the user can then ask to check again. */
export const POLL_TIMEOUT_MS = 120_000;

/**
 *  idle        - nothing exported yet
 *  requesting  - the POST is in flight; there is no job id yet
 *  pending     - the job waits in the server's queue
 *  processing  - the server is writing the file
 *  completed   - the file can be downloaded
 *  failed      - the request or the job failed; the user may start a new export
 *  interrupted - the job may still be running, but its status is unknown ("Check again")
 *  expired     - the server no longer knows the job
 */
export type ExportState =
  | { phase: 'idle' | 'requesting' | 'pending' | 'processing' | 'completed' }
  | { phase: 'failed' | 'interrupted' | 'expired'; message: string };

/**
 * Exports the current collection: one POST, then polling until the job ends, then download.
 *
 * - The shared lock is held from the click until the job ends or is lost, so the
 *   collection cannot change underneath it and no second export can start.
 * - Polling runs only while the page is attached. The job itself is part of the
 *   collection's snapshot; coming back or reloading resumes it with a GET, never a POST.
 * - One poll starts only after the previous one was answered.
 */
@Injectable({ providedIn: 'root' })
export class CollectionExportStore {
  private readonly api = inject(CollectionsApiService);
  private readonly auth = inject(AuthService);
  private readonly collections = inject(CollectionStore);
  private readonly lock = inject(CollectionOperationLock);

  private readonly _state = linkedSignal<number | null, ExportState>({
    source: this.auth.userId,
    computation: () => untracked(() => restoredState(this.collections.exportJob())),
  });
  private readonly _downloading = linkedSignal<number | null, boolean>({
    source: this.auth.userId,
    computation: () => false,
  });
  private readonly _downloadError = linkedSignal<number | null, string | null>({
    source: this.auth.userId,
    computation: () => null,
  });

  private attached = false;
  private token: OperationToken | null = null;
  private polling: Subscription | null = null;
  private download$: Subscription | null = null;

  readonly state = this._state.asReadonly();
  readonly downloading = this._downloading.asReadonly();
  readonly downloadError = this._downloadError.asReadonly();

  /** A job that was accepted but has not ended, as far as we know. */
  private readonly hasUnresolvedJob = computed(
    () => this.collections.exportJob()?.completed === false,
  );

  readonly canExport = computed(
    () =>
      this.collections.items().length > 0 &&
      this.lock.operation() === null &&
      !this.hasUnresolvedJob() &&
      !this._downloading(),
  );

  /**
   * Not while a request that changes data is in flight. In particular, an export POST must
   * first be answered and its job id saved.
   */
  readonly canStartNew = computed(() => {
    const operation = this.lock.operation();
    return operation === null || (operation === 'export' && this.hasUnresolvedJob());
  });

  /** The finished file no longer matches the collection. */
  readonly outOfDate = computed(() => {
    const job = this.collections.exportJob();
    const quoteIds = this.collections.quoteIds();
    return (
      job?.completed === true &&
      (job.quoteIds.length !== quoteIds.size || job.quoteIds.some((id) => !quoteIds.has(id)))
    );
  });

  private lastUserId = this.auth.userId();
  private readonly userChangeEffect = effect(() => {
    const userId = this.auth.userId();
    if (userId === this.lastUserId) return;
    this.lastUserId = userId;
    untracked(() => {
      // An export POST is left to finish: see CollectionStore.recordExportJob.
      this.stopPolling();
      this.download$?.unsubscribe();
      this.token = null;
      if (this.attached) this.resume();
    });
  });

  /** The page is open: continue an unfinished job. */
  attach(): void {
    this.attached = true;
    this.resume();
  }

  /** The page is closed: stop polling, keep the job. */
  detach(): void {
    this.attached = false;
    this.stopPolling();
  }

  requestExport(): void {
    const userId = this.auth.userId();
    const collection = this.collections.collection();
    if (userId === null || !collection || !this.canExport()) return;
    const token = this.lock.acquire('export');
    if (!token) return;

    this.token = token;
    const quoteIds = collection.items.map((item) => item.quoteId);
    this.collections.setExportJob(null);
    this._downloadError.set(null);
    this._state.set({ phase: 'requesting' });

    // Never unsubscribed: once sent, the server may have created the job.
    this.api.requestExport(collection.id).subscribe({
      next: ({ jobId }) => {
        // Signed out, back in, and exporting again already: that newer job wins.
        if (!this.lock.isHeldBy(token) && this.lock.operation() === 'export') return;
        const job: SavedExportJob = { jobId, quoteIds, completed: false };
        if (!this.collections.recordExportJob(userId, collection.id, job)) return;
        this._state.set({ phase: 'pending' });
        if (this.lock.isHeldBy(token)) {
          this.startPolling(POLL_INTERVAL_MS);
        } else {
          this.resume(); // the same user signed in again before the answer came
        }
      },
      error: (error: unknown) => {
        if (!this.lock.isHeldBy(token)) return;
        this._state.set({ phase: 'failed', message: collectionErrorMessage('export', error) });
        this.releaseLock();
      },
    });
  }

  /** Asks for the status of the same job again. Never starts a new one. */
  checkAgain(): void {
    if (this._state().phase === 'interrupted') this.resume();
  }

  download(): void {
    const userId = this.auth.userId();
    const collection = this.collections.collection();
    const job = this.collections.exportJob();
    if (userId === null || !collection || !job?.completed || this._downloading()) return;

    const isCurrent = () =>
      this.collections.isCurrent(userId, collection.id) &&
      this.collections.exportJob()?.jobId === job.jobId;

    this._downloading.set(true);
    this._downloadError.set(null);
    this.download$ = this.api.downloadExport(job.jobId).subscribe({
      next: ({ body, headers }) => {
        if (!isCurrent()) return;
        this._downloading.set(false);
        try {
          if (!body) throw new Error('The response had no file.');
          const fallback = `collection-${collection.id}-export.csv`;
          saveFile(body, fileNameFrom(headers.get('Content-Disposition'), fallback));
        } catch {
          this._downloadError.set('The file could not be saved. Try the download again.');
        }
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this._downloading.set(false);
        const status = error instanceof HttpErrorResponse ? error.status : null;
        if (status === 404 || status === 410) {
          this.loseJob();
        } else if (status === 409 && this.lock.operation() === null) {
          // The server says it is not finished after all: follow it again.
          this.collections.setExportJob({ ...job, completed: false });
          this._state.set({ phase: 'pending' });
          this.holdLock();
          this.startPolling(POLL_INTERVAL_MS);
        } else {
          this._downloadError.set(collectionErrorMessage('download', error));
        }
      },
    });
  }

  /** Lets go of the collection and any job that is already saved, so a new one can be created. */
  startNewCollection(): void {
    if (!this.canStartNew()) return;
    this.stopPolling();
    this.download$?.unsubscribe();
    this._downloading.set(false);
    this._downloadError.set(null);
    this._state.set({ phase: 'idle' });
    this.collections.forget();
    this.releaseLock();
  }

  // --- internals -------------------------------------------------------------------

  private resume(): void {
    if (!this.hasUnresolvedJob() || this.polling || !this.holdLock()) return;
    if (this._state().phase !== 'processing') this._state.set({ phase: 'pending' });
    this.startPolling(0);
  }

  private startPolling(initialDelay: number): void {
    const userId = this.auth.userId();
    const collectionId = this.collections.collection()?.id;
    const jobId = this.collections.exportJob()?.jobId;
    if (!this.attached || this.polling || !userId || !collectionId || !jobId) return;

    const isCurrent = () => this.collections.isCurrent(userId, collectionId);

    this.polling = timer(initialDelay)
      .pipe(
        // repeat() asks again only after the previous request has completed.
        switchMap(() =>
          defer(() => this.api.getExportJob(jobId)).pipe(repeat({ delay: POLL_INTERVAL_MS })),
        ),
        takeWhile(({ status }) => status !== 'Completed' && status !== 'Failed', true),
        takeUntil(timer(POLL_TIMEOUT_MS)),
      )
      .subscribe({
        next: (job) => {
          if (isCurrent()) this.applyStatus(job);
        },
        error: (error: unknown) => {
          this.polling = null;
          if (!isCurrent()) return;
          if (error instanceof HttpErrorResponse && error.status === 404) {
            this.loseJob();
          } else {
            this.interrupt(collectionErrorMessage('status', error));
          }
        },
        complete: () => {
          this.polling = null;
          if (isCurrent() && this.hasUnresolvedJob()) {
            this.interrupt('The export is taking longer than expected. It may still finish.');
          }
        },
      });
  }

  private stopPolling(): void {
    this.polling?.unsubscribe();
    this.polling = null;
  }

  private applyStatus({ status, errorMessage }: CollectionExportJobResponse): void {
    switch (status) {
      case 'Pending':
        this._state.set({ phase: 'pending' });
        break;
      case 'Processing':
        this._state.set({ phase: 'processing' });
        break;
      case 'Completed': {
        const job = this.collections.exportJob();
        if (job) this.collections.setExportJob({ ...job, completed: true });
        this._state.set({ phase: 'completed' });
        this.releaseLock();
        break;
      }
      case 'Failed':
        this.collections.setExportJob(null);
        this._state.set({ phase: 'failed', message: errorMessage || 'The export failed.' });
        this.releaseLock();
        break;
    }
  }

  /** Keeps the job and the lock: the export may still be running. */
  private interrupt(message: string): void {
    this._state.set({ phase: 'interrupted', message });
  }

  private loseJob(): void {
    this.collections.setExportJob(null);
    this._state.set({ phase: 'expired', message: EXPORT_LOST_MESSAGE });
    this.releaseLock();
  }

  private holdLock(): boolean {
    if (!this.lock.isHeldBy(this.token)) this.token = this.lock.acquire('export');
    return this.token !== null;
  }

  private releaseLock(): void {
    this.lock.release(this.token);
    this.token = null;
  }
}

/** The state after a reload or sign-in, from the saved job. attach() then checks an open one. */
function restoredState(job: SavedExportJob | null): ExportState {
  if (!job) return { phase: 'idle' };
  return { phase: job.completed ? 'completed' : 'pending' };
}
