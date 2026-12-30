/**
 * The file name in a Content-Disposition header, or `fallback` when there is none that can
 * be used. `filename*` (RFC 5987, UTF-8) wins over quoted and unquoted `filename`.
 */
export function fileNameFrom(contentDisposition: string | null, fallback: string): string {
  const header = contentDisposition ?? '';
  const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(header)?.[1];
  const quoted = /(?:^|;)\s*filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header)?.[1];
  const unquoted = /(?:^|;)\s*filename\s*=\s*([^";\s][^";]*)/i.exec(header)?.[1];

  const candidates = [
    encoded === undefined ? null : decode(encoded.trim()),
    quoted?.replace(/\\(.)/g, '$1'),
    unquoted,
  ];
  for (const candidate of candidates) {
    const name = safeName(candidate ?? '');
    if (name) return name;
  }
  return fallback;
}

/** Saves a blob through a temporary link. The object URL is always revoked, also on failure. */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // One tick later: some browsers read the URL only after the click has been handled.
    setTimeout(() => URL.revokeObjectURL(url));
  }
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null; // malformed percent-encoding
  }
}

/** The last path segment, without control characters or characters Windows refuses. */
function safeName(value: string): string {
  const segment = value.split(/[\\/]/).pop() ?? '';
  const name = segment.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').trim();
  return /^\.*$/.test(name) ? '' : name;
}
