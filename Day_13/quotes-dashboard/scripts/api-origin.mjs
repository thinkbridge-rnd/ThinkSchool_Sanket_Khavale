import { readFile } from 'node:fs/promises';
import ts from 'typescript';

/** Returns why `value` may not be used as the production API origin, or null when it is fine. */
export function apiOriginProblem(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return 'it is not a valid URL';
  }

  const { protocol, origin, hostname } = new URL(value);
  if (protocol !== 'https:') {
    return 'it must start with https://';
  }
  if (/placeholder/i.test(value) || /(^|\.)(invalid|example|test|localhost)\.?$/.test(hostname)) {
    return 'it is a placeholder, not a real host';
  }
  // Also refuses credentials: only scheme, host and an optional port are left in an origin.
  if (value !== origin) {
    return 'it must be only an origin: no path, query, fragment, credentials or trailing slash';
  }
  return null;
}

/** Reads `apiBaseUrl` as the build will see it, instead of searching the source text. */
export async function readApiBaseUrl(environmentFile) {
  const { outputText } = ts.transpileModule(await readFile(environmentFile, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const module = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);
  return module.environment?.apiBaseUrl;
}

/** Only an explicit development build may skip the check; anything else counts as production. */
export function isDevelopmentBuild(args) {
  const values = args.flatMap((arg, i) => {
    const [, inline] = /^(?:--configuration|-c)(?:=(.*))?$/.exec(arg) ?? [];
    return /^(--configuration|-c)(=|$)/.test(arg) ? [inline ?? args[i + 1]] : [];
  });
  return values.length > 0 && values.every((value) => value === 'development');
}
