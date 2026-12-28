import { HttpErrorResponse } from '@angular/common/http';

import { CollectionAction, collectionErrorMessage } from './collection-error-messages';

const failed = (status: number, error: unknown = null) => new HttpErrorResponse({ status, error });

describe('collectionErrorMessage', () => {
  it('400: shows the reason in `detail`, not the generic title', () => {
    const body = {
      title: 'Invalid collection operation.',
      detail: 'Quote already exists in the collection.',
    };
    expect(collectionErrorMessage('add', failed(400, body))).toBe(body.detail);
  });

  it('400 without detail: falls back to the title or validation messages', () => {
    expect(collectionErrorMessage('add', failed(400, { title: 'Bad.' }))).toBe('Bad.');
    const validation = { errors: { Name: ['Name is wrong.'] } };
    expect(collectionErrorMessage('create', failed(400, validation))).toBe('Name is wrong.');
  });

  it.each<[CollectionAction, number, string]>([
    ['add', 401, 'session has expired'],
    ['export', 403, 'not allowed'],
    ['create', 404, 'not available on this server'],
    ['add', 404, 'was not found'],
    ['remove', 404, 'was not found'],
    ['export', 404, 'was not found'],
    ['status', 404, 'no longer available'],
    ['download', 404, 'no longer available'],
    ['download', 409, 'not ready'],
    ['download', 410, 'no longer available'],
    ['export', 503, 'queue is full'],
    ['status', 500, 'HTTP 500'],
    ['status', 0, 'Cannot reach the server'],
  ])('%s, HTTP %i: "%s"', (action, status, text) => {
    expect(collectionErrorMessage(action, failed(status))).toContain(text);
  });

  it('a blob error body (failed download) still gives a readable message', () => {
    const error = failed(500, new Blob(['{"title":"x"}']));
    expect(collectionErrorMessage('download', error)).toContain('HTTP 500');
  });

  it('an error that is not from HTTP does not leak its text', () => {
    expect(collectionErrorMessage('add', new Error('secret'))).not.toContain('secret');
  });
});
