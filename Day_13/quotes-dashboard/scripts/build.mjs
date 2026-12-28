/**
 * `npm run build`: refuses a production build while src/environments/environment.ts
 * has no real Function origin, then runs `ng build` with the same arguments.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { apiOriginProblem, isDevelopmentBuild, readApiBaseUrl } from './api-origin.mjs';

const args = process.argv.slice(2);

if (!isDevelopmentBuild(args)) {
  const problem = apiOriginProblem(
    await readApiBaseUrl(new URL('../src/environments/environment.ts', import.meta.url)),
  );
  if (problem) {
    console.error(
      `Production build stopped. apiBaseUrl in src/environments/environment.ts: ${problem}.`,
    );
    process.exit(1);
  }
}

const ng = fileURLToPath(new URL('../node_modules/@angular/cli/bin/ng.js', import.meta.url));
process.exit(spawnSync(process.execPath, [ng, 'build', ...args], { stdio: 'inherit' }).status ?? 1);
