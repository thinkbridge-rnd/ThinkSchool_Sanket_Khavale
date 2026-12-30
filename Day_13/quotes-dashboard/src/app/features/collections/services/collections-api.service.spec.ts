/** CollectionsApiService: exact requests and how answers are passed on (controlled HTTP). */
import { HttpResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CollectionsApiService } from './collections-api.service';

describe('CollectionsApiService', () => {
  let api: CollectionsApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(CollectionsApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('create: POST with only the name', async () => {
    const result = firstValueFrom(api.create('Stoics'));
    const call = http.expectOne('/api/collections');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ name: 'Stoics' });
    const created = { id: 4, name: 'Stoics', ownerId: 1, items: [] };
    call.flush(created, { status: 201, statusText: 'Created' });
    expect(await result).toEqual(created);
  });

  it('addQuote: POST with the quote id, answers the whole collection', async () => {
    const result = firstValueFrom(api.addQuote(4, 9));
    const call = http.expectOne('/api/collections/4/items');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ quoteId: 9 });
    const body = { id: 4, name: 'A', ownerId: 1, items: [{ quoteId: 9, addedAt: 'now' }] };
    call.flush(body);
    expect(await result).toEqual(body);
  });

  it('removeQuote: DELETE, accepts 204 without a body', async () => {
    const result = firstValueFrom(api.removeQuote(4, 9));
    const call = http.expectOne('/api/collections/4/items/9');
    expect(call.request.method).toBe('DELETE');
    call.flush(null, { status: 204, statusText: 'No Content' });
    expect(await result).toBeNull();
  });

  it('requestExport: POST without a body, accepts 202', async () => {
    const result = firstValueFrom(api.requestExport(4));
    const call = http.expectOne('/api/collections/4/exports');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toBeNull();
    call.flush({ jobId: 'job-1', status: 'Pending' }, { status: 202, statusText: 'Accepted' });
    expect(await result).toEqual({ jobId: 'job-1', status: 'Pending' });
  });

  it('getExportJob: GET, with the id kept inside its path segment', () => {
    api.getExportJob('a/../b').subscribe();
    const call = http.expectOne('/api/jobs/a%2F..%2Fb');
    expect(call.request.method).toBe('GET');
  });

  it('downloadExport: GET as a blob, with the response headers', async () => {
    const result = firstValueFrom(api.downloadExport('job-1'));
    const call = http.expectOne('/api/jobs/job-1/download');
    expect(call.request.method).toBe('GET');
    expect(call.request.responseType).toBe('blob');
    call.flush(new Blob(['QuoteId']), {
      headers: { 'Content-Disposition': 'attachment; filename=x.csv' },
    });
    const response: HttpResponse<Blob> = await result;
    expect(response.headers.get('Content-Disposition')).toContain('x.csv');
    expect(await response.body?.text()).toBe('QuoteId');
  });
});
