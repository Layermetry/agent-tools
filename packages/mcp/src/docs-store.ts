// Where the docs text comes from: the live docs site, and nowhere else.
//
// The server keeps no copy of the docs on disk. Every answer is built from pages it
// reads from https://layermetry.com/docs, so a docs change reaches every assistant
// within the cache time below, without anyone updating anything.
//
// Three kinds of request go to the docs site:
// - one page as Markdown: /docs/md/<path>.md (read_doc, the setup and feature guides);
// - the page list: /docs/llms.txt (suggestions when a page path is wrong);
// - every page in one file: /docs/llms-full.txt (search_docs builds its index from it).
//
// Rules, and why:
// - A page path is checked before anything is fetched. Only lower-case letters,
//   digits, hyphens and single slashes are allowed, up to 200 characters. A path
//   such as "../admin" or "__proto__" is answered with "no such page" at once, and
//   no request leaves the server.
// - Every page request has a short timeout (4 seconds by default). An assistant waits
//   for the tool, so a slow site must not hold it up. llms-full.txt is about 2 MB on
//   the wire, so it gets 20 seconds.
// - Successful answers are kept in memory for 15 minutes, under the page path, so two
//   spellings of one page share one entry. The memory keeps at most 100 pages and
//   drops the one used least recently, so a long-running server cannot grow without end.
// - After 3 outage-type failures (network errors, timeouts, 5xx answers) within one
//   minute, the store stops asking the site for one minute and answers at once that
//   the docs site is unreachable. A 404 or a page that is not Markdown says nothing
//   about the site's health, so it never causes a pause. Without the pause, an
//   outage would add the full timeout to every call.
// - When the site cannot answer, the tools say so plainly (DocsUnavailableError).
//   They never answer from an old copy of a page. The one exception is the search
//   index: if refreshing llms-full.txt fails, the copy read less than an hour ago is
//   still searched, and the answer says when it was read.

import { DOCS_SITE } from './catalog.js';
import { splitFullText } from './full-text.js';

export interface DocsStoreOptions {
  /** Base address of the docs, without a trailing slash. Also set by LAYERMETRY_DOCS_BASE_URL. */
  baseUrl?: string;
  timeoutMs?: number;
  /** Timeout for llms-full.txt, which is much larger than one page. */
  fullTextTimeoutMs?: number;
  cacheTtlMs?: number;
  /** The most pages kept in memory. */
  cacheMaxEntries?: number;
  /** How old the last good llms-full.txt may be when a refresh fails and it is used anyway. */
  fullTextMaxStaleMs?: number;
  /** How long to skip the live site after it failed repeatedly. */
  failurePauseMs?: number;
  /** How many outage-type failures within failureWindowMs start a pause. */
  failureThreshold?: number;
  failureWindowMs?: number;
  /** A fetch function, so tests can serve their own docs or simulate an outage. */
  fetch?: typeof fetch;
}

export interface PageResult {
  path: string;
  markdown: string;
}

export interface FullText {
  pages: Record<string, string>;
  /** When the docs site sent this text (or confirmed it unchanged). */
  fetchedAt: number;
  /** True when a refresh failed and this older copy is used. */
  stale: boolean;
}

interface CacheEntry {
  markdown: string;
  at: number;
}

export interface IndexEntry {
  path: string;
  title: string;
  description: string;
  /** "video", "image" or "" for pages that belong to neither. */
  editor: string;
}

/** The docs site could not be reached. The message is written for the assistant and the developer. */
export class DocsUnavailableError extends Error {
  constructor(
    readonly docsUrl: string,
    readonly reason: string,
  ) {
    super(
      `The Layermetry docs site (${docsUrl}) could not be reached just now: ${reason}. ` +
        'This server reads the docs live and keeps no copy of them, so it cannot answer this until the site responds. ' +
        `Try again in a minute. The same pages are at ${docsUrl} in a browser.`,
    );
    this.name = 'DocsUnavailableError';
  }
}

export const MAX_PATH_LENGTH = 200;
const VALID_PATH = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;

/** An answer that says nothing about the site's health (a 404, or HTML instead of Markdown). */
class PageProblem extends Error {}

interface Fetched {
  status: number;
  text: string;
  etag: string | null;
}

export class DocsStore {
  readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fullTextTimeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly cacheMaxEntries: number;
  private readonly fullTextMaxStaleMs: number;
  private readonly failurePauseMs: number;
  private readonly failureThreshold: number;
  private readonly failureWindowMs: number;
  private readonly fetchImpl: typeof fetch;
  /** A Map keeps insertion order, so its first key is the one used least recently. */
  private readonly cache = new Map<string, CacheEntry>();
  private index: CacheEntry | null = null;
  private fullText: (FullText & { etag: string | null; checkedAt: number }) | null = null;
  private fullTextRequest: Promise<FullText> | null = null;
  private readonly inFlight = new Map<string, Promise<Fetched>>();
  private recentFailures: number[] = [];
  private liveDownUntil = 0;
  private lastLiveError = '';

  constructor(options: DocsStoreOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.LAYERMETRY_DOCS_BASE_URL ?? DOCS_SITE).replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? 4000;
    this.fullTextTimeoutMs = options.fullTextTimeoutMs ?? 20_000;
    this.cacheTtlMs = options.cacheTtlMs ?? 15 * 60 * 1000;
    this.cacheMaxEntries = options.cacheMaxEntries ?? 100;
    this.fullTextMaxStaleMs = options.fullTextMaxStaleMs ?? 60 * 60 * 1000;
    this.failurePauseMs = options.failurePauseMs ?? 60 * 1000;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.failureWindowMs = options.failureWindowMs ?? 60 * 1000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  /**
   * Turns a page path, a docs link or a .md link into the canonical page path, or
   * returns null when the result is not a valid path. Nothing is fetched here.
   */
  normalisePath(input: string): string | null {
    if (input.length > MAX_PATH_LENGTH * 2) return null;
    let path = input.trim();
    path = path.replace(/^https?:\/\/(www\.)?layermetry\.com(?=\/)/i, '');
    path = path.split('#')[0].split('?')[0];
    path = path.replace(/^\/?docs\/md\//, '').replace(/^\/?docs\//, '').replace(/^\/?md\//, '').replace(/^\//, '');
    path = path.replace(/\.md$/, '').replace(/\/$/, '');
    if (path.length === 0 || path.length > MAX_PATH_LENGTH || !VALID_PATH.test(path)) return null;
    return path;
  }

  /** For tests and diagnostics. */
  cacheKeys(): string[] {
    return [...this.cache.keys()];
  }

  isPaused(): boolean {
    return Date.now() < this.liveDownUntil;
  }

  private cacheGet(path: string): string | undefined {
    const entry = this.cache.get(path);
    if (!entry) return undefined;
    this.cache.delete(path);
    if (Date.now() - entry.at >= this.cacheTtlMs) return undefined; // expired: dropped
    this.cache.set(path, entry); // used now, so it moves to the end
    return entry.markdown;
  }

  private cacheSet(path: string, markdown: string): void {
    this.cache.delete(path);
    this.cache.set(path, { markdown, at: Date.now() });
    // Expired entries go first; then the least recently used, until the cap holds.
    for (const [key, entry] of this.cache) {
      if (Date.now() - entry.at >= this.cacheTtlMs) this.cache.delete(key);
    }
    while (this.cache.size > this.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
    }
  }

  /**
   * One GET to the docs site. Two identical requests at the same moment share one
   * fetch. 4xx answers throw PageProblem; 5xx answers, network errors and timeouts
   * throw a plain Error. A 304 answer (unchanged since the ETag we sent) is returned.
   */
  private fetchLive(url: string, timeoutMs: number, etag?: string | null): Promise<Fetched> {
    const key = `${url} ${etag ?? ''}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const request = (async () => {
      const headers: Record<string, string> = {};
      if (etag) headers['if-none-match'] = etag;
      const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers });
      if (response.status === 304) return { status: 304, text: '', etag: etag ?? null };
      if (response.status >= 400 && response.status < 500) throw new PageProblem(`the docs site answered HTTP ${response.status}`);
      if (!response.ok) throw new Error(`the docs site answered HTTP ${response.status}`);
      return { status: response.status, text: await response.text(), etag: response.headers.get('etag') };
    })();
    this.inFlight.set(key, request);
    request.then(
      () => this.inFlight.delete(key),
      () => this.inFlight.delete(key),
    );
    return request;
  }

  private noteFailure(error: unknown): string {
    const message = describeFailure(error);
    if (error instanceof PageProblem) return message;
    // Network errors, timeouts and 5xx answers count towards a pause.
    const now = Date.now();
    this.recentFailures = [...this.recentFailures.filter((t) => now - t < this.failureWindowMs), now];
    this.lastLiveError = message;
    if (this.recentFailures.length >= this.failureThreshold) {
      this.liveDownUntil = now + this.failurePauseMs;
      this.recentFailures = [];
    }
    return message;
  }

  private unavailable(reason: string): DocsUnavailableError {
    return new DocsUnavailableError(this.baseUrl, reason);
  }

  private pausedError(): DocsUnavailableError {
    return this.unavailable(`it failed ${this.failureThreshold} times within a minute (last: ${this.lastLiveError}), so this server waits a minute before asking again`);
  }

  /**
   * Reads one page. Returns null when the path is not valid or the docs site has no
   * such page. Throws DocsUnavailableError when the docs site cannot be reached.
   */
  async getPage(input: string): Promise<PageResult | null> {
    const path = this.normalisePath(input);
    if (!path) return null;
    const cached = this.cacheGet(path);
    if (cached !== undefined) return { path, markdown: cached };
    if (this.isPaused()) throw this.pausedError();
    try {
      const { text: markdown } = await this.fetchLive(`${this.baseUrl}/md/${path}.md`, this.timeoutMs);
      // A missing page can come back as an HTML error page. Real pages start with a heading.
      if (!markdown.trimStart().startsWith('#')) return null;
      this.cacheSet(path, markdown);
      return { path, markdown };
    } catch (error) {
      if (error instanceof PageProblem) return null;
      throw this.unavailable(this.noteFailure(error));
    }
  }

  /** The page list from llms.txt. Throws DocsUnavailableError when the docs site cannot be reached. */
  async getIndex(): Promise<IndexEntry[]> {
    if (!this.index || Date.now() - this.index.at >= this.cacheTtlMs) {
      if (this.isPaused()) throw this.pausedError();
      try {
        const { text } = await this.fetchLive(`${this.baseUrl}/llms.txt`, this.timeoutMs);
        this.index = { markdown: text, at: Date.now() };
      } catch (error) {
        throw this.unavailable(this.noteFailure(error));
      }
    }
    const entries = parseLlmsTxt(this.index.markdown);
    // llms.txt lists only part of the docs. Topic pages such as video/captions are
    // reachable only through links. When the full text has been read already (for a
    // search), its pages fill the gaps; it is not fetched just for this.
    if (this.fullText) {
      const known = new Set(entries.map((e) => e.path));
      for (const [path, markdown] of Object.entries(this.fullText.pages)) {
        if (known.has(path)) continue;
        const title = /^#\s+(.*)$/m.exec(markdown)?.[1]?.trim() ?? path;
        const description = /^>\s+(.*)$/m.exec(markdown)?.[1]?.trim() ?? '';
        entries.push({ path, title, description, editor: editorOf(path) });
      }
    }
    return entries;
  }

  /**
   * Every docs page, from llms-full.txt. Read again after the cache time; an unchanged
   * file costs one small request, because the ETag the site sent is sent back and the
   * site answers 304 Not Modified. Throws DocsUnavailableError when the site cannot be
   * reached and no copy younger than an hour is in memory.
   */
  async getFullText(): Promise<FullText> {
    const now = Date.now();
    if (this.fullText && now - this.fullText.checkedAt < this.cacheTtlMs) return this.fullText;
    // Many searches at once wait for one download.
    this.fullTextRequest ??= this.refreshFullText().finally(() => {
      this.fullTextRequest = null;
    });
    return this.fullTextRequest;
  }

  private async refreshFullText(): Promise<FullText> {
    const previous = this.fullText;
    const usePrevious = (reason: string): FullText => {
      if (previous && Date.now() - previous.fetchedAt < this.fullTextMaxStaleMs) {
        return { pages: previous.pages, fetchedAt: previous.fetchedAt, stale: true };
      }
      throw this.unavailable(reason);
    };
    if (this.isPaused()) return usePrevious(this.pausedError().reason);
    try {
      const answer = await this.fetchLive(`${this.baseUrl}/llms-full.txt`, this.fullTextTimeoutMs, previous?.etag);
      const now = Date.now();
      if (answer.status === 304 && previous) {
        this.fullText = { ...previous, fetchedAt: now, checkedAt: now, stale: false };
        return this.fullText;
      }
      const pages = splitFullText(answer.text);
      // A file with almost no pages means the site is broken, not that the docs shrank.
      if (Object.keys(pages).length < 10) throw new PageProblem('llms-full.txt held fewer than 10 pages');
      this.fullText = { pages, fetchedAt: now, checkedAt: now, stale: false, etag: answer.etag };
      return this.fullText;
    } catch (error) {
      return usePrevious(this.noteFailure(error));
    }
  }

  /** A short line that says where an answer came from. */
  sourceLine(fullText?: FullText): string {
    if (fullText?.stale) {
      const time = new Date(fullText.fetchedAt).toISOString().slice(11, 16);
      return `Source: the docs at ${this.baseUrl}, as read at ${time} UTC today. The site did not answer a newer request just now.`;
    }
    return `Source: live docs at ${this.baseUrl}.`;
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'it did not answer in time';
    return error.message;
  }
  return String(error);
}

function editorOf(path: string): string {
  if (path.startsWith('video/')) return 'video';
  if (path.startsWith('image/')) return 'image';
  return '';
}

/** Reads the "- [Title](link): description" lines of llms.txt. */
export function parseLlmsTxt(text: string): IndexEntry[] {
  const entries: IndexEntry[] = [];
  const pattern = /^\s*-\s+\[([^\]]+)\]\((https?:\/\/[^)]+)\)(?::\s*(.*))?$/gm;
  for (const match of text.matchAll(pattern)) {
    const path = match[2].replace(/^https?:\/\/[^/]+\/docs\/(md\/)?/, '').replace(/\.md$/, '');
    entries.push({ path, title: match[1], description: (match[3] ?? '').trim(), editor: editorOf(path) });
  }
  return entries;
}
