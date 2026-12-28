import { Injectable, effect, inject } from '@angular/core';

import { AuthService } from '../../../core/auth/auth.service';
import { CollectionResponse } from '../../../core/models/collection.models';

const KEY_PREFIX = 'quotes-explorer.collections.v1.';

/** The backend returns only quote ids, so the text is remembered from the quote list. */
export interface KnownQuote {
  author: string;
  text: string;
}

export interface SavedExportJob {
  jobId: string;
  /** What the collection contained when the export was requested. */
  quoteIds: number[];
  /** True once the server reported Completed: the file can be downloaded. */
  completed: boolean;
}

/** Everything the collections page needs after a reload. Never tokens or CSV data. */
export interface CollectionSnapshot {
  collection: CollectionResponse;
  quotes: Record<number, KnownQuote>;
  exportJob: SavedExportJob | null;
}

/**
 * Keeps one collection per user in sessionStorage, because the API cannot return a
 * collection again after a page reload.
 *
 * The key contains the user id, and a snapshot is used only if its owner matches. The id
 * keeps users apart in this tab; what someone may do is decided by the backend alone.
 *
 * Being signed out is not enough to delete anything: the session may still be restoring,
 * or may have expired. Only an explicit sign-out deletes that user's snapshot.
 */
@Injectable({ providedIn: 'root' })
export class CollectionSnapshotStorage {
  private readonly auth = inject(AuthService);
  /** The user of the current session, remembered so that sign-out knows whose data to delete. */
  private currentUserId: number | null = null;

  private readonly deleteOnSignOutEffect = effect(() => {
    const userId = this.auth.userId();
    const sessionEnd = this.auth.sessionEnd();
    if (userId === null && this.currentUserId !== null && sessionEnd === 'signed-out') {
      this.remove(this.currentUserId);
    }
    this.currentUserId = userId;
  });

  /** The user's snapshot, or null. An unusable one is deleted. */
  read(userId: number): CollectionSnapshot | null {
    let stored: string | null;
    try {
      stored = sessionStorage.getItem(KEY_PREFIX + userId);
    } catch {
      return null;
    }
    if (stored === null) return null;

    const snapshot = parse(stored);
    if (snapshot?.collection.ownerId === userId) return snapshot;
    this.remove(userId);
    return null;
  }

  write(userId: number, snapshot: CollectionSnapshot): void {
    try {
      sessionStorage.setItem(KEY_PREFIX + userId, JSON.stringify(snapshot));
    } catch {
      // Storage unavailable or full: the collection lives in memory only. An older
      // snapshot must not come back after a reload.
      this.remove(userId);
    }
  }

  remove(userId: number): void {
    try {
      sessionStorage.removeItem(KEY_PREFIX + userId);
    } catch {
      // Nothing is stored if storage is unavailable.
    }
  }
}

function parse(stored: string): CollectionSnapshot | null {
  try {
    const value: unknown = JSON.parse(stored);
    return isSnapshot(value) ? value : null;
  } catch {
    return null;
  }
}

function isSnapshot(value: unknown): value is CollectionSnapshot {
  if (!isRecord(value)) return false;
  const { collection, quotes, exportJob } = value;
  return (
    isRecord(collection) &&
    isId(collection['id']) &&
    isId(collection['ownerId']) &&
    typeof collection['name'] === 'string' &&
    Array.isArray(collection['items']) &&
    collection['items'].every((item) => isRecord(item) && isId(item['quoteId'])) &&
    isRecord(quotes) &&
    Object.values(quotes).every(
      (quote) =>
        isRecord(quote) && typeof quote['author'] === 'string' && typeof quote['text'] === 'string',
    ) &&
    (exportJob === null || isExportJob(exportJob))
  );
}

function isExportJob(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['jobId'] === 'string' &&
    value['jobId'].length > 0 &&
    typeof value['completed'] === 'boolean' &&
    Array.isArray(value['quoteIds']) &&
    value['quoteIds'].every(isId)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}
