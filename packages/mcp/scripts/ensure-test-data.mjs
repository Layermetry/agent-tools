#!/usr/bin/env node
// Makes sure the two files the tests need are present, and downloads them if not:
//
// - generated/sdk-types.json: the published SDK type files (scripts/fetch-sdk-types.mjs).
// - .test-docs/llms.txt and .test-docs/llms-full.txt: the docs page list and every docs
//   page in one file, read from https://layermetry.com/docs. The tests serve them
//   through a fake fetch (test/docs-site.ts), so the tests themselves never wait on the
//   network and every run of one download gives the same results.
//
// Both folders are ignored by git: no copy of the docs or the types is committed or
// distributed. To test against the newest docs and types, run
//   npm run test:refresh
// which deletes both and downloads them again.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const typesFile = fileURLToPath(new URL('generated/sdk-types.json', root));
const docsDir = fileURLToPath(new URL('.test-docs/', root));
const DOCS = process.env.LAYERMETRY_DOCS_BASE_URL ?? 'https://layermetry.com/docs';

if (process.argv.includes('--refresh')) {
  rmSync(typesFile, { force: true });
  rmSync(docsDir, { recursive: true, force: true });
}

if (!existsSync(typesFile)) {
  execFileSync(process.execPath, [fileURLToPath(new URL('scripts/fetch-sdk-types.mjs', root)), typesFile], { stdio: 'inherit' });
}

for (const name of ['llms.txt', 'llms-full.txt']) {
  const file = `${docsDir}${name}`;
  if (existsSync(file)) continue;
  const response = await fetch(`${DOCS}/${name}`, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${DOCS}/${name} answered ${response.status}`);
  mkdirSync(docsDir, { recursive: true });
  writeFileSync(file, await response.text());
  console.log(`Downloaded ${DOCS}/${name} for the tests`);
}
