import { safeReturnUrl } from './return-url';

describe('safeReturnUrl', () => {
  it.each([
    '/',
    '/quotes/123',
    '/quotes/123?from=card&page=2#top',
    '/quotes/12%33', // an encoded digit is still an internal path
    '/quotes/1?next=https%3A%2F%2Fevil.com', // only data inside the query string
    '/login-help', // not the login page
  ])('accepts %s unchanged', (url) => {
    expect(safeReturnUrl(url)).toBe(url);
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['relative', 'quotes/123'],
    ['external https', 'https://evil.com/quotes/1'],
    ['external, mixed case', 'HtTpS://evil.com'],
    ['script', 'javascript:alert(1)'],
    ['data', 'data:text/html,<script>alert(1)</script>'],
    ['protocol-relative', '//evil.com'],
    ['three slashes', '///evil.com'],
    ['backslash', '/\\evil.com'],
    ['two backslashes', '\\\\evil.com'],
    ['tab between slashes', '/\t/evil.com'],
    ['newline between slashes', '/\n/evil.com'],
    ['leading space', ' //evil.com'],
    ['double slash later in the path', '/quotes//evil.com'],
    ['dot segments', '/quotes/..//evil.com'],
    ['malformed encoding', '/quotes/%E0%A4%A'],
    ['login page', '/login'],
    ['login page with its own returnUrl', '/login?returnUrl=%2Flogin'],
  ])('rejects %s', (_name, url) => {
    expect(safeReturnUrl(url)).toBeNull();
  });

  it.each([
    ['external URL', 'https%3A%2F%2Fevil.com'],
    ['script', 'javascript%3Aalert(1)'],
    ['protocol-relative', '%2F%2Fevil.com'],
    ['second slash', '/%2Fevil.com'],
    ['second slash, lower case', '/%2fevil.com'],
    ['backslash', '/%5Cevil.com'],
    ['tab', '/%09/evil.com'],
    ['newline', '/%0A/evil.com'],
    ['null character', '/%00/evil.com'],
    ['dot segments', '/quotes/%2E%2E/%2Fevil.com'],
    ['double-encoded slash', '/%252Fevil.com'],
    ['double-encoded backslash', '/%255Cevil.com'],
    ['triple-encoded slash', '/%25252Fevil.com'],
    ['more layers than are checked', '/%2525252525252Fevil.com'],
    ['login page', '/%6Cogin'],
  ])('rejects encoded %s', (_name, url) => {
    expect(safeReturnUrl(url)).toBeNull();
  });
});
