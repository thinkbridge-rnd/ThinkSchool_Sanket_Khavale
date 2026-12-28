/** jsdom has no object URLs and downloads nothing: both are replaced here. */
import { fileNameFrom, saveFile } from './save-file';

describe('fileNameFrom', () => {
  it.each([
    ['unquoted', 'attachment; filename=collection-1-export.csv', 'collection-1-export.csv'],
    ['quoted', 'attachment; filename="my export.csv"', 'my export.csv'],
    ['quoted with ; inside', 'attachment; filename="a;b.csv"; size=3', 'a;b.csv'],
    ['escaped quotes', 'attachment; filename="a\\"b.csv"', 'ab.csv'],
    ['encoded', "attachment; filename*=UTF-8''na%C3%AFve.csv", 'naïve.csv'],
    [
      'ASP.NET: both, encoded wins',
      "attachment; filename=plain.csv; filename*=UTF-8''b%20c.csv",
      'b c.csv',
    ],
    ['other case and spaces', 'Attachment ; FileName = "x.csv"', 'x.csv'],
    [
      'malformed encoding: the plain name',
      "attachment; filename=plain.csv; filename*=UTF-8''%E0%A4%A",
      'plain.csv',
    ],
    ['path removed', 'attachment; filename="../../etc/x.csv"', 'x.csv'],
    ['encoded path removed', "attachment; filename*=UTF-8''..%2F..%5Cy.csv", 'y.csv'],
    ['control characters removed', "attachment; filename*=UTF-8''a%0D%0Ab.csv", 'ab.csv'],
  ])('%s', (_name, header, expected) => {
    expect(fileNameFrom(header, 'fallback.csv')).toBe(expected);
  });

  it.each([
    null,
    '',
    'attachment',
    'attachment; filename=',
    'attachment; filename=""',
    'attachment; filename=".."',
  ])('fallback for %j', (header) =>
    expect(fileNameFrom(header, 'fallback.csv')).toBe('fallback.csv'),
  );
});

describe('saveFile', () => {
  const create = vi.fn(() => 'blob:test');
  const revoke = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    create.mockClear();
    revoke.mockClear();
  });

  it('clicks a temporary link with the name, then removes it and revokes the URL', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe('x.csv');
      expect(this.href).toBe('blob:test');
      expect(this.isConnected).toBe(true);
    });
    saveFile(new Blob(['a']), 'x.csv');
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
  });

  it('also revokes the URL and removes the link when saving throws', () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveFile(new Blob(['a']), 'x.csv')).toThrow('blocked');
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
