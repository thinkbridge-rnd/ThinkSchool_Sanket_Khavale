import assert from 'node:assert/strict';
import { test } from 'node:test';

import { apiOriginProblem, isDevelopmentBuild, readApiBaseUrl } from './api-origin.mjs';

const environments = new URL('../src/environments/', import.meta.url);

for (const value of [
  'https://quotes-bff.azurewebsites.net',
  'https://quotes-bff-abc123.centralindia-01.azurewebsites.net',
  'https://bff.contoso.com:8443',
]) {
  test(`accepts ${value}`, () => assert.equal(apiOriginProblem(value), null));
}

for (const value of [
  undefined,
  '',
  '/api',
  'quotes-bff.azurewebsites.net',
  'https://',
  'https://<function-host>',
  'http://quotes-bff.azurewebsites.net',
  'https://quotes-bff-placeholder.invalid',
  'https://quotes-bff.invalid',
  'https://quotes-bff.invalid.',
  'https://PLACEHOLDER.azurewebsites.net',
  'https://localhost',
  'https://quotes-bff.azurewebsites.net/',
  'https://quotes-bff.azurewebsites.net/api',
  'https://quotes-bff.azurewebsites.net?x=1',
  'https://quotes-bff.azurewebsites.net#x',
  'https://user:pw@quotes-bff.azurewebsites.net',
  ' https://quotes-bff.azurewebsites.net',
]) {
  test(`rejects ${JSON.stringify(value)}`, () => assert.notEqual(apiOriginProblem(value), null));
}

test('development keeps relative /api URLs', async () => {
  assert.equal(await readApiBaseUrl(new URL('environment.development.ts', environments)), '');
});

test('the production value can be read', async () => {
  assert.equal(typeof (await readApiBaseUrl(new URL('environment.ts', environments))), 'string');
});

test('only an explicit development build skips the check', () => {
  for (const args of [['--configuration', 'development'], ['--configuration=development'], ['-c', 'development']]) {
    assert.equal(isDevelopmentBuild(args), true, args.join(' '));
  }
  for (const args of [
    [],
    ['--configuration', 'production'],
    ['--configuration=production,development'],
    ['-c', 'development', '-c', 'production'],
    ['--configuration'],
    ['--output-path', 'development'],
  ]) {
    assert.equal(isDevelopmentBuild(args), false, args.join(' '));
  }
});
