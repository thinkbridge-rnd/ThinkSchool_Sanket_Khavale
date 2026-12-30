import { Injectable, computed, inject, linkedSignal } from '@angular/core';

import { AuthService } from '../../../core/auth/auth.service';

export type CollectionOperation = 'create' | 'add' | 'remove' | 'export';

/** Proof of holding the lock. Compared by identity, so an old token releases nothing. */
export interface OperationToken {
  readonly operation: CollectionOperation;
}

/**
 * The one lock shared by CollectionStore and CollectionExportStore: at most one operation
 * that changes or exports the collection runs at a time.
 *
 * It frees itself when the signed-in user changes. A late response for the previous user
 * still holds only its old token, so it cannot release the new user's lock.
 */
@Injectable({ providedIn: 'root' })
export class CollectionOperationLock {
  private readonly held = linkedSignal<number | null, OperationToken | null>({
    source: inject(AuthService).userId,
    computation: () => null,
  });

  /** The running operation, or null when a new one may start. */
  readonly operation = computed(() => this.held()?.operation ?? null);

  /** Takes the lock at once, or returns null when another operation holds it. */
  acquire(operation: CollectionOperation): OperationToken | null {
    if (this.held()) return null;
    const token: OperationToken = { operation };
    this.held.set(token);
    return token;
  }

  isHeldBy(token: OperationToken | null): boolean {
    return token !== null && this.held() === token;
  }

  release(token: OperationToken | null): void {
    if (this.isHeldBy(token)) this.held.set(null);
  }
}
