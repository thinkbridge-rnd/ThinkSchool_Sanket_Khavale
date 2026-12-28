import { Injectable, computed, effect, inject, linkedSignal } from '@angular/core';
import { Observable, Subscription, finalize } from 'rxjs';

import { AuthService } from '../../../core/auth/auth.service';
import { ToastService } from '../../../core/layout/toast/toast.service';
import { CollectionResponse } from '../../../core/models/collection.models';
import { QuoteResponse } from '../../../core/models/quote.models';
import { collectionErrorMessage } from '../collection-error-messages';
import { CollectionsApiService } from '../services/collections-api.service';
import { CollectionOperationLock } from './collection-operation-lock';
import {
  CollectionSnapshot,
  CollectionSnapshotStorage,
  KnownQuote,
  SavedExportJob,
} from './collection-snapshot.storage';

/** Backend limit (Collection.AddItem). */
export const MAX_COLLECTION_QUOTES = 50;

type EditOperation = 'create' | 'add' | 'remove';

/** A failed change, shown next to where it was started. */
export interface CollectionFailure {
  operation: EditOperation;
  /** The quote it was about; null for "create". */
  quoteId: number | null;
  message: string;
}

/** One quote of the collection. `quote` is null when its text is not known in this tab. */
export interface CollectionItemView {
  quoteId: number;
  quote: KnownQuote | null;
}

/**
 * The signed-in user's current collection.
 *
 * It only ever shows what the server confirmed, and follows AuthService.userId: when the
 * user changes, the old data is gone at once and the new user's snapshot is loaded.
 * Changes go through the lock shared with CollectionExportStore.
 */
@Injectable({ providedIn: 'root' })
export class CollectionStore {
  private readonly api = inject(CollectionsApiService);
  private readonly auth = inject(AuthService);
  private readonly lock = inject(CollectionOperationLock);
  private readonly snapshots = inject(CollectionSnapshotStorage);
  private readonly toast = inject(ToastService);

  private readonly state = linkedSignal<number | null, CollectionSnapshot | null>({
    source: this.auth.userId,
    computation: (userId) => (userId === null ? null : this.snapshots.read(userId)),
  });
  private readonly _failure = linkedSignal<number | null, CollectionFailure | null>({
    source: this.auth.userId,
    computation: () => null,
  });
  private readonly _pendingQuoteId = linkedSignal<number | null, number | null>({
    source: this.auth.userId,
    computation: () => null,
  });
  private request: Subscription | null = null;

  readonly collection = computed(() => this.state()?.collection ?? null);
  readonly exportJob = computed(() => this.state()?.exportJob ?? null);
  readonly failure = this._failure.asReadonly();
  /** The quote being added or removed. */
  readonly pendingQuoteId = this._pendingQuoteId.asReadonly();
  readonly operation = this.lock.operation;

  readonly items = computed<CollectionItemView[]>(() => {
    const state = this.state();
    return (state?.collection.items ?? []).map(({ quoteId }) => ({
      quoteId,
      quote: state?.quotes[quoteId] ?? null,
    }));
  });
  readonly quoteIds = computed<ReadonlySet<number>>(
    () => new Set(this.items().map((item) => item.quoteId)),
  );
  readonly isFull = computed(() => this.items().length >= MAX_COLLECTION_QUOTES);

  private readonly cancelOnUserChangeEffect = effect(() => {
    this.auth.userId();
    this.request?.unsubscribe();
    this.request = null;
  });

  create(name: string): void {
    if (this.collection()) return;
    this.run('create', null, this.api.create(name), (collection) => {
      this.save({ collection, quotes: {}, exportJob: null });
      this.toast.showSuccess(`Collection “${collection.name}” created.`);
    });
  }

  addQuote({ id, author, text }: QuoteResponse): void {
    const collection = this.collection();
    if (!collection || this.quoteIds().has(id) || this.isFull()) return;
    this.run('add', id, this.api.addQuote(collection.id, id), (updated) => {
      this.update((state) => ({
        ...state,
        collection: updated,
        quotes: { ...state.quotes, [id]: { author, text } },
      }));
      this.toast.showSuccess('Quote added to the collection.');
    });
  }

  /** The quote stays visible until the server has confirmed the removal. */
  removeQuote(quoteId: number): void {
    const collection = this.collection();
    if (!collection || !this.quoteIds().has(quoteId)) return;
    this.run('remove', quoteId, this.api.removeQuote(collection.id, quoteId), () => {
      this.update((state) => {
        const { [quoteId]: _removed, ...quotes } = state.quotes;
        const items = state.collection.items.filter((item) => item.quoteId !== quoteId);
        return { ...state, collection: { ...state.collection, items }, quotes };
      });
      this.toast.showInfo('Quote removed from the collection.');
    });
  }

  // --- used by CollectionExportStore ---------------------------------------------

  /**
   * Records the job of an answered export request. If that user's session expired
   * meanwhile, the job goes into their kept snapshot instead of being lost.
   * Returns false when it does not belong to what is on screen now.
   */
  recordExportJob(userId: number, collectionId: number, job: SavedExportJob): boolean {
    if (this.isCurrent(userId, collectionId)) {
      this.setExportJob(job);
      return true;
    }
    if (this.auth.userId() !== userId) {
      const snapshot = this.snapshots.read(userId);
      if (snapshot?.collection.id === collectionId) {
        this.snapshots.write(userId, { ...snapshot, exportJob: job });
      }
    }
    return false;
  }

  setExportJob(exportJob: SavedExportJob | null): void {
    this.update((state) => ({ ...state, exportJob }));
  }

  isCurrent(userId: number, collectionId: number): boolean {
    return this.auth.userId() === userId && this.collection()?.id === collectionId;
  }

  /** Forgets the collection in this browser. It stays on the server. */
  forget(): void {
    const userId = this.auth.userId();
    if (userId !== null) this.snapshots.remove(userId);
    this.state.set(null);
    this._failure.set(null);
  }

  // --- internals -------------------------------------------------------------------

  /** Sends one change under the shared lock. Does nothing while another operation runs. */
  private run<T>(
    operation: EditOperation,
    quoteId: number | null,
    request: Observable<T>,
    onSuccess: (response: T) => void,
  ): void {
    const userId = this.auth.userId();
    if (userId === null) return;
    const token = this.lock.acquire(operation);
    if (!token) return;

    this._failure.set(null);
    this._pendingQuoteId.set(quoteId);
    // Holding the token means: same user, and no other operation since. So the
    // collection cannot have been replaced either.
    this.request = request
      .pipe(
        finalize(() => {
          if (!this.lock.isHeldBy(token)) return;
          this._pendingQuoteId.set(null);
          this.lock.release(token);
        }),
      )
      .subscribe({
        next: (response) => {
          if (this.lock.isHeldBy(token)) onSuccess(response);
        },
        error: (error: unknown) => {
          if (!this.lock.isHeldBy(token)) return;
          const message = collectionErrorMessage(operation, error);
          this._failure.set({ operation, quoteId, message });
        },
      });
  }

  private update(change: (state: CollectionSnapshot) => CollectionSnapshot): void {
    const state = this.state();
    if (state) this.save(change(state));
  }

  private save(state: CollectionSnapshot): void {
    this.state.set(state);
    const userId = this.auth.userId();
    if (userId !== null) this.snapshots.write(userId, state);
  }
}
