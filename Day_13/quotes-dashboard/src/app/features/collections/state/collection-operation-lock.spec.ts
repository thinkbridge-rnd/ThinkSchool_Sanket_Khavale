import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AuthService } from '../../../core/auth/auth.service';
import { CollectionOperationLock } from './collection-operation-lock';

describe('CollectionOperationLock', () => {
  const userId = signal<number | null>(1);
  let lock: CollectionOperationLock;

  beforeEach(() => {
    userId.set(1);
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { userId } }],
    });
    lock = TestBed.inject(CollectionOperationLock);
  });

  it('one holder at a time, whatever the operation', () => {
    const token = lock.acquire('export');
    expect(token).not.toBeNull();
    expect(lock.operation()).toBe('export');
    expect(lock.acquire('add')).toBeNull();
    expect(lock.acquire('export')).toBeNull();

    lock.release(token);
    expect(lock.operation()).toBeNull();
    expect(lock.acquire('add')).not.toBeNull();
  });

  it('only the current token releases it', () => {
    const old = lock.acquire('add');
    lock.release(old);
    const current = lock.acquire('add');
    lock.release(old);
    lock.release(null);
    expect(lock.isHeldBy(current)).toBe(true);
    expect(lock.isHeldBy(old)).toBe(false);
  });

  it('a user change frees it, and the previous user’s token no longer counts', () => {
    const first = lock.acquire('export');
    userId.set(2);
    expect(lock.operation()).toBeNull();
    const second = lock.acquire('remove');
    lock.release(first);
    expect(lock.isHeldBy(second)).toBe(true);
  });
});
