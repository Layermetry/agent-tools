// A stand-in for https://layermetry.com/docs, for the tests.
//
// The server reads the docs live and keeps no copy of them. The tests must not depend
// on the network while they run, so scripts/ensure-test-data.mjs downloads llms.txt and
// llms-full.txt once into .test-docs/ (ignored by git), and this file serves them:
// - /docs/llms.txt and /docs/llms-full.txt as they are;
// - /docs/md/<path>.md as the page cut out of llms-full.txt, which is the same text the
//   real site serves at that address (checked for all 125 pages on 4 December 2026).

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { splitFullText } from '../src/full-text.js';

const DIR = fileURLToPath(new URL('../.test-docs/', import.meta.url));

let files: { llmsTxt: string; fullText: string; pages: Record<string, string> } | null = null;

export function testDocs() {
  if (!files) {
    const fullText = readFileSync(`${DIR}llms-full.txt`, 'utf8');
    files = { llmsTxt: readFileSync(`${DIR}llms.txt`, 'utf8'), fullText, pages: splitFullText(fullText) };
  }
  return files;
}

/** Answers one docs URL the way the docs site does. */
export function docsResponse(url: string, base = 'https://layermetry.com/docs'): Response {
  const docs = testDocs();
  const path = url.startsWith(base) ? url.slice(base.length) : '';
  if (path === '/llms.txt') return new Response(docs.llmsTxt, { status: 200, headers: { etag: '"index"' } });
  if (path === '/llms-full.txt') return new Response(docs.fullText, { status: 200, headers: { etag: '"full-1"' } });
  const page = /^\/md\/(.+)\.md$/.exec(path)?.[1];
  if (page && Object.hasOwn(docs.pages, page)) return new Response(docs.pages[page], { status: 200, headers: { 'content-type': 'text/markdown' } });
  return new Response('Not found', { status: 404 });
}

/** A fetch function that serves the docs from .test-docs and records every URL asked for. */
export function docsSiteFetch() {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    return docsResponse(url);
  }) as typeof fetch;
  return { fn, calls };
}

/** A real HTTP docs site on a free port, for tests that start the built server as a process. */
export async function startDocsSite(): Promise<{ baseUrl: string; close: () => void }> {
  const server = createServer((req, res) => {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/docs`;
    const response = docsResponse(`http://127.0.0.1:${port}${req.url ?? '/'}`, base);
    void response.text().then((body) => {
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}/docs`, close: () => server.close() };
}
