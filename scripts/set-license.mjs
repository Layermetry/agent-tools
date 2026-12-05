#!/usr/bin/env node
// Sets the licence everywhere it appears, in one step, so the places cannot drift:
// the npm package's "license" field, the plugin's "license" field, and the two
// LICENSE files (repository root and npm package).
//
// Usage: node scripts/set-license.mjs MIT path/to/licence-text.txt

import { readFileSync, writeFileSync } from 'node:fs';

const [spdx, textFile] = process.argv.slice(2);
if (!spdx || !textFile) {
  console.error('Usage: node scripts/set-license.mjs <SPDX id> <file with the licence text>');
  process.exit(1);
}
const root = new URL('../', import.meta.url);
const text = readFileSync(textFile, 'utf8');
for (const file of ['LICENSE', 'packages/mcp/LICENSE']) writeFileSync(new URL(file, root), text);
for (const file of ['packages/mcp/package.json', 'plugins/media-editor/.claude-plugin/plugin.json']) {
  const url = new URL(file, root);
  const json = JSON.parse(readFileSync(url, 'utf8'));
  json.license = spdx;
  writeFileSync(url, `${JSON.stringify(json, null, 2)}\n`);
}
console.log(`Licence set to ${spdx} in package.json, plugin.json and both LICENSE files.`);
