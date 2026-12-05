// The server reads the docs live and keeps no copy of them (owner decision O-125).
// These tests check what happens when the docs site answers, when it is down, and
// that every failure reaches the assistant as a plain, honest tool error.

import { describe, expect, it } from 'vitest';
import { DocsStore, DocsUnavailableError } from '../src/docs-store.js';
import { createLayermetryContext } from '../src/server.js';
import { docsResponse, docsSiteFetch } from './docs-site.js';
import { connect, textOf } from './helpers.js';

/** A fetch that fails like a network outage, and counts its calls. */
function brokenFetch() {
  const calls: string[] = [];
  const fn = (async (url: string | URL | Request) => {
    calls.push(String(url));
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  return { fn, calls };
}

/** A fetch that answers every page with fixed Markdown. */
function fixedFetch(body = '# Live page\n\nLIVE-MARKER') {
  const calls: string[] = [];
  const fn = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(body, { status: 200, headers: { 'content-type': 'text/markdown' } });
  }) as typeof fetch;
  return { fn, calls };
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected a rejection');
}

describe('pages come from the live docs site', () => {
  it('reads the Markdown address of the page', async () => {
    const live = fixedFetch();
    const store = new DocsStore({ fetch: live.fn });
    const page = await store.getPage('video/frameworks/nextjs');
    expect(page?.markdown).toContain('LIVE-MARKER');
    expect(live.calls[0]).toBe('https://layermetry.com/docs/md/video/frameworks/nextjs.md');
  });

  it('when the site is down, says so plainly and does not invent an answer', async () => {
    const broken = brokenFetch();
    const store = new DocsStore({ fetch: broken.fn });
    const error = await rejection(store.getPage('video/frameworks/nextjs'));
    expect(error).toBeInstanceOf(DocsUnavailableError);
    expect(error.message).toContain('could not be reached just now: fetch failed');
    expect(error.message).toContain('keeps no copy');
    expect(broken.calls.length).toBe(1);
  });

  it('pauses the live site only after 3 network failures within a minute', async () => {
    const broken = brokenFetch();
    const store = new DocsStore({ fetch: broken.fn, failurePauseMs: 60_000 });
    await rejection(store.getPage('video/frameworks/nextjs'));
    await rejection(store.getPage('video/frameworks/vue'));
    expect(store.isPaused()).toBe(false);
    await rejection(store.getPage('image/overview'));
    expect(store.isPaused()).toBe(true);
    const paused = await rejection(store.getPage('image/quickstart'));
    await rejection(store.getPage('video/quickstart'));
    // Three calls went to the network; after the third failure the store paused, so
    // the last two were answered at once, without waiting for a timeout.
    expect(broken.calls.length).toBe(3);
    expect(paused.message).toContain('waits a minute before asking again');
  });

  it('a 5xx answer counts as an outage', async () => {
    const calls: string[] = [];
    const fn = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const store = new DocsStore({ fetch: fn });
    for (const path of ['video/overview', 'image/overview', 'video/quickstart', 'image/quickstart']) await rejection(store.getPage(path));
    expect(store.isPaused()).toBe(true);
    expect(calls.length).toBe(3);
  });

  it('4xx answers and non-Markdown answers mean "no such page" and never pause the live site', async () => {
    let status = 404;
    const calls: string[] = [];
    const fn = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return status === 200 ? new Response('<html>oops</html>', { status: 200 }) : new Response('missing', { status });
    }) as typeof fetch;
    const store = new DocsStore({ fetch: fn });
    for (let i = 0; i < 4; i += 1) expect(await store.getPage(`video/no-such-page-${i}`)).toBeNull();
    status = 200;
    for (let i = 0; i < 4; i += 1) expect(await store.getPage(`video/also-missing-${i}`)).toBeNull();
    expect(store.isPaused()).toBe(false);
    expect(calls.length).toBe(8);
  });

  it('a timeout counts as an outage, and the answer comes quickly', async () => {
    const slow = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
      })) as typeof fetch;
    const store = new DocsStore({ fetch: slow, timeoutMs: 50 });
    const started = Date.now();
    const error = await rejection(store.getPage('video/overview'));
    expect(error.message).toContain('it did not answer in time');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('get_setup_guide during an outage is a tool error that explains the outage', async () => {
    const broken = brokenFetch();
    const { client } = await connect({ context: createLayermetryContext({ fetch: broken.fn }) });
    const result = await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'nextjs', editor: 'image' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('The Layermetry docs site (https://layermetry.com/docs) could not be reached just now');
    expect(textOf(result)).toContain('fetch failed');
  });

  it('get_setup_guide names the live docs as its source', async () => {
    const { client } = await connect({ context: createLayermetryContext({ fetch: docsSiteFetch().fn }) });
    const text = textOf(await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'vue', editor: 'video' } }));
    expect(text).toContain('Source: live docs at https://layermetry.com/docs.');
  });

  it('read_doc for a missing page still answers "no such page" when llms.txt is unreachable', async () => {
    const fn = (async (url: string | URL | Request) =>
      String(url).endsWith('/llms.txt') ? Promise.reject(new TypeError('fetch failed')) : new Response('missing', { status: 404 })) as typeof fetch;
    const { client } = await connect({ context: createLayermetryContext({ fetch: fn }) });
    const result = await client.callTool({ name: 'read_doc', arguments: { path: 'video/no-such-page' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('There is no docs page "video/no-such-page"');
  });
});

describe('search reads every page from llms-full.txt', () => {
  it('fetches llms-full.txt once, and only asks "has it changed?" after the cache time', async () => {
    const calls: Array<{ url: string; etag: string | null }> = [];
    const fn = (async (url: string | URL | Request, init?: RequestInit) => {
      const etag = new Headers(init?.headers).get('if-none-match');
      calls.push({ url: String(url), etag });
      if (etag === '"full-1"') return new Response(null, { status: 304 });
      return docsResponse(String(url));
    }) as typeof fetch;
    const store = new DocsStore({ fetch: fn, cacheTtlMs: 1000 });
    const first = await store.getFullText();
    await store.getFullText(); // within the cache time: no request
    expect(calls.length).toBe(1);
    expect(Object.keys(first.pages).length).toBeGreaterThan(100);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const second = await store.getFullText();
    expect(calls.length).toBe(2);
    expect(calls[1].etag).toBe('"full-1"');
    // Unchanged: the same pages object, so the search index is not rebuilt.
    expect(second.pages).toBe(first.pages);
    expect(second.stale).toBe(false);
  });

  it('uses the copy read less than an hour ago when a refresh fails, and says when it was read', async () => {
    let down = false;
    const fn = (async (url: string | URL | Request) => {
      if (down) throw new TypeError('fetch failed');
      return docsResponse(String(url));
    }) as typeof fetch;
    const store = new DocsStore({ fetch: fn, cacheTtlMs: 1 });
    await store.getFullText();
    down = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const old = await store.getFullText();
    expect(old.stale).toBe(true);
    expect(store.sourceLine(old)).toMatch(/as read at \d\d:\d\d UTC today\. The site did not answer a newer request just now\./);
  });

  it('refuses a copy older than an hour', async () => {
    let down = false;
    const fn = (async (url: string | URL | Request) => {
      if (down) throw new TypeError('fetch failed');
      return docsResponse(String(url));
    }) as typeof fetch;
    const store = new DocsStore({ fetch: fn, cacheTtlMs: 1, fullTextMaxStaleMs: 2 });
    await store.getFullText();
    down = true;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await rejection(store.getFullText())).toBeInstanceOf(DocsUnavailableError);
  });

  it('search_docs during an outage with no copy is a tool error', async () => {
    const { client } = await connect({ context: createLayermetryContext({ fetch: brokenFetch().fn }) });
    const result = await client.callTool({ name: 'search_docs', arguments: { query: 'export progress' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('could not be reached just now');
  });

  it('search_docs names the live docs as its source', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'search_docs', arguments: { query: 'License Validation Failed' } }));
    expect(text).toContain('read_doc path');
    expect(text).toContain('Source: live docs at https://layermetry.com/docs.');
  });
});
