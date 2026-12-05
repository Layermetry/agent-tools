#!/usr/bin/env node
// Downloads the public type files and READMEs of the published Layermetry SDK
// packages, at their npm "latest" version, into generated/sdk-types.json.
//
// Who runs it:
// - the Docker build of the hosted server (deploy/Dockerfile), so each deploy carries
//   the newest published types;
// - the tests, when the file is missing (scripts/ensure-test-data.mjs).
//
// The file is never committed (see .gitignore) and never part of anything users
// install. It holds only what npm already publishes to everyone.
//
//   node scripts/fetch-sdk-types.mjs            write generated/sdk-types.json
//   node scripts/fetch-sdk-types.mjs <file>     write to another file

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const REGISTRY = process.env.NPM_REGISTRY_URL ?? 'https://registry.npmjs.org';
const OUT = resolve(process.argv[2] ?? fileURLToPath(new URL('../generated/sdk-types.json', import.meta.url)));

// The SDK packages whose types and READMEs the server can show.
const PACKAGES = ['media-editor', 'image-editor', 'video-editor', 'print-export', 'localisation'];

async function fetchOk(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

// Reads the files we need out of an npm tarball (a gzipped tar file).
// A tar file is a row of 512-byte headers, each followed by the file's bytes
// rounded up to 512. This small reader avoids needing the "tar" program.
function readTar(gzipped, wanted) {
  const tar = gunzipSync(gzipped);
  const files = {};
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    if (!name) break;
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
    const start = offset + 512;
    if (wanted.includes(fullName)) files[fullName] = tar.subarray(start, start + size).toString('utf8');
    offset = start + Math.ceil(size / 512) * 512;
  }
  return files;
}

const packages = {};
for (const short of PACKAGES) {
  const name = `@layermetry/${short}`;
  const meta = await (await fetchOk(`${REGISTRY}/${name.replace('/', '%2f')}/latest`, 60_000)).json();
  const tarball = Buffer.from(await (await fetchOk(meta.dist.tarball, 120_000)).arrayBuffer());
  const wanted = [
    'package/README.md',
    'package/dist/types/embed.d.ts',
    'package/dist/types/react.d.ts',
    'package/dist/types/index.d.ts',
    'package/dist/index.d.ts',
  ];
  const files = readTar(tarball, wanted);
  const types = {};
  for (const [path, text] of Object.entries(files)) {
    if (path.endsWith('.d.ts')) types[path.replace(/^package\//, '')] = text;
  }
  if (Object.keys(types).length === 0) throw new Error(`${name}@${meta.version} has none of the expected type files`);
  packages[short] = { name, version: meta.version, readme: files['package/README.md'] ?? '', types };
  console.log(`${name}@${meta.version}: ${Object.keys(types).length} type files`);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify({ generatedAt: new Date().toISOString(), packages })}\n`);
console.log(`Wrote ${OUT}`);
