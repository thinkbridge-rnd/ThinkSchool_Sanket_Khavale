/** Encoding layers to peel off before giving up; a real app URL never needs this many. */
const MAX_DECODE_PASSES = 5;

/**
 * Returns `value` if it is safe to navigate to after login, otherwise null.
 *
 * `returnUrl` comes from the address bar, so anyone can craft a link with it.
 * Only paths inside this app are accepted. The path is checked again after every
 * round of percent-decoding, so `/%2Fevil.com` is refused just like `//evil.com`.
 * The query string is kept as it is: an encoded URL there is only data.
 */
export function safeReturnUrl(value: string | null): string | null {
  if (value === null || !isPlainText(value)) {
    return null;
  }

  let path = value.split(/[?#]/, 1)[0];
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass++) {
    if (!isInternalPath(path)) {
      return null;
    }
    const decoded = decode(path);
    if (decoded === path) {
      return value;
    }
    if (decoded === null) {
      return null;
    }
    path = decoded;
  }
  return null;
}

/** Browsers treat `\` like `/` and drop tabs and newlines, so neither may appear. */
function isPlainText(text: string): boolean {
  return !/[\\\u0000-\u001f\u007f]/.test(text);
}

function isInternalPath(path: string): boolean {
  return (
    path.startsWith('/') &&
    !path.includes('//') &&
    isPlainText(path) &&
    !path.split('/').some((segment) => segment === '.' || segment === '..') &&
    !/^\/login(?:[/;(]|$)/.test(path) // returning to the login page would go nowhere
  );
}

function decode(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null; // malformed percent-encoding
  }
}
