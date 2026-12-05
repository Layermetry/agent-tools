// The public web service around the MCP endpoint: https://mcp.layermetry.com.
//
// http.ts answers MCP requests. This file adds what a public address needs in front of
// it, in this order for each request:
//
// 1. Routes. /mcp is the MCP endpoint. /healthz and /health answer "ok" for health
//    checks. / says what this address is. Anything else is 404.
// 2. A per-client rate limit, with a clear 429 answer (see RateLimiter below).
// 3. A request-size limit: a body over 64 KiB is refused with 413 before it is read
//    further. Tool arguments are at most 200 characters each, so real requests are far
//    smaller.
// 4. The Host and Origin checks, and the MCP handling itself (http.ts).
// 5. One log line per MCP request with only: the MCP method, the tool name (one of the
//    six), the protocol era, the HTTP status, the outcome and the duration. Never the
//    request body, the tool arguments, the answer or the client's IP address.

import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createLayermetryMcpHandler, MAX_REQUEST_BODY_BYTES, toWebRequest, writeWebResponse, type LayermetryHttpOptions } from './http.js';
import { createLayermetryContext } from './server.js';

/** The six tool names. Only these are ever written to the log. */
const TOOL_NAMES = new Set(['get_setup_guide', 'list_options', 'get_types', 'read_doc', 'get_feature_guide', 'search_docs']);

/** MCP methods written to the log by name. Any other method is logged as "other". */
const LOGGED_METHODS = new Set([
  'server/discover',
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
  'prompts/list',
  'prompts/get',
  'completion/complete',
  'subscriptions/listen',
  'notifications/cancelled',
]);

/** The host names a request may be addressed to in local development. Always allowed. */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

export interface LogEntry {
  severity: 'INFO' | 'WARNING' | 'ERROR';
  message: string;
  [key: string]: unknown;
}

export interface RateLimitOptions {
  /** Requests a client may make per minute, on average. */
  perMinute: number;
  /** Requests a client may make at once, after a quiet spell. */
  burst: number;
}

export interface ServiceOptions extends Omit<LayermetryHttpOptions, 'allowedHostnames' | 'allowedOriginHostnames'> {
  /** Public host names, for example ["mcp.layermetry.com"]. The localhost names are always added. */
  publicHostnames?: string[];
  rateLimit?: RateLimitOptions;
  /**
   * true on Cloud Run: the client's address is the last entry of X-Forwarded-For, which
   * Google's front end adds. false locally: the address of the connection is used.
   */
  trustForwardedFor?: boolean;
  /** Where log lines go. Default: one JSON line per entry on stdout (Cloud Logging reads it). */
  log?: (entry: LogEntry) => void;
}

export const DEFAULT_RATE_LIMIT: RateLimitOptions = { perMinute: 120, burst: 60 };

/**
 * A token bucket per client. Each client starts with `burst` tokens; every request
 * takes one; tokens come back at perMinute / 60 per second, up to `burst`.
 *
 * Why these numbers by default (120 per minute, 60 at once): connecting costs an
 * assistant 2 to 5 requests, and a busy integration session makes a few dozen tool
 * calls in a minute. Several developers behind one office address share one bucket,
 * so the limit is generous. A script that floods the endpoint is held to 2 requests a
 * second.
 *
 * The limit is kept in memory in each container. Cloud Run may run up to 3 containers
 * (deploy/deploy-cloud-run.sh), and a client that reaches several of them gets up to
 * that many times the limit.
 *
 * Client addresses are never stored as they are: the key is a hash of the address and
 * a random value made when the container starts, so not even the memory of a running
 * container holds a list of IP addresses.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly salt = randomBytes(16);
  private readonly refillPerMs: number;
  private lastSweep = 0;

  constructor(private readonly options: RateLimitOptions = DEFAULT_RATE_LIMIT) {
    this.refillPerMs = options.perMinute / 60_000;
  }

  /** Takes one token. Returns 0 when allowed, or the seconds to wait. */
  take(clientAddress: string, now = Date.now()): number {
    const key = createHash('sha256').update(this.salt).update(clientAddress).digest('base64url').slice(0, 22);
    this.sweep(now);
    const bucket = this.buckets.get(key) ?? { tokens: this.options.burst, at: now };
    bucket.tokens = Math.min(this.options.burst, bucket.tokens + (now - bucket.at) * this.refillPerMs);
    bucket.at = now;
    this.buckets.set(key, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.max(1, Math.ceil((1 - bucket.tokens) / this.refillPerMs / 1000));
  }

  /** Drops buckets that are full again, so memory holds only recent clients. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000 && this.buckets.size < 50_000) return;
    this.lastSweep = now;
    const fullAfterMs = this.options.burst / this.refillPerMs;
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.at >= fullAfterMs) this.buckets.delete(key);
    }
    // A flood from very many addresses: start again rather than grow without end.
    if (this.buckets.size >= 50_000) this.buckets.clear();
  }

  get size(): number {
    return this.buckets.size;
  }
}

function jsonRpcError(status: number, message: string, headers: Record<string, string> = {}, id: unknown = null): Response {
  return Response.json({ jsonrpc: '2.0', error: { code: -32000, message }, id }, { status, headers });
}

/** Reads a request body, refusing it once it is larger than the limit. */
async function readLimited(request: Request, limit: number): Promise<{ text: string } | { tooLarge: true }> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > limit) return { tooLarge: true };
  if (!request.body) return { text: '' };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return { tooLarge: true };
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

interface RequestFacts {
  method: string;
  tool?: string;
  era: 'modern' | 'legacy' | 'unknown';
  id?: unknown;
}

/** Picks out the few facts that may be logged. Nothing else from the body is kept. */
function factsOf(body: unknown, request: Request): RequestFacts {
  const message = Array.isArray(body) ? body[0] : body;
  if (!message || typeof message !== 'object') return { method: 'unparsed', era: 'unknown' };
  const { method, params, id } = message as { method?: unknown; params?: { name?: unknown; _meta?: Record<string, unknown> }; id?: unknown };
  const name = typeof method === 'string' && LOGGED_METHODS.has(method) ? method : 'other';
  const tool = name === 'tools/call' && typeof params?.name === 'string' ? (TOOL_NAMES.has(params.name) ? params.name : 'unknown') : undefined;
  const modern = Boolean(params?._meta && 'io.modelcontextprotocol/protocolVersion' in params._meta) || /^2026-/.test(request.headers.get('mcp-protocol-version') ?? '');
  return { method: name, tool, era: modern ? 'modern' : 'legacy', id };
}

/** Finds whether a tools/call answer was a success, a tool error or a protocol error. */
async function outcomeOf(response: Response): Promise<string> {
  if (response.status >= 400) return 'http_error';
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('json') && !type.includes('event-stream')) return 'ok';
  const text = await response.clone().text();
  // A legacy answer is an event stream: "event: message\ndata: {...}".
  const json = type.includes('event-stream') ? (/^data: (.*)$/m.exec(text)?.[1] ?? '') : text;
  try {
    const parsed = JSON.parse(json) as { error?: unknown; result?: { isError?: boolean } };
    if (parsed.error) return 'rpc_error';
    if (parsed.result?.isError) return 'tool_error';
    return 'ok';
  } catch {
    return 'unreadable';
  }
}

export type ServiceHandler = (request: Request, clientAddress: string) => Promise<Response>;

/** Builds the whole service as one function from a web Request to a web Response. */
export function createServiceHandler(options: ServiceOptions = {}): ServiceHandler {
  const log = options.log ?? ((entry: LogEntry) => process.stdout.write(`${JSON.stringify(entry)}\n`));
  const context = options.context ?? createLayermetryContext(options);
  const hostnames = [...new Set([...(options.publicHostnames ?? []), ...LOCAL_HOSTNAMES])];
  const mcp = createLayermetryMcpHandler({
    ...options,
    context,
    allowedHostnames: hostnames,
    allowedOriginHostnames: hostnames,
    // An SDK error outside a response: only its kind is logged, never request content.
    onError: (error) => log({ severity: 'WARNING', message: 'mcp handler error', error: error.name }),
  });
  const limiter = new RateLimiter(options.rateLimit ?? DEFAULT_RATE_LIMIT);
  const perMinute = (options.rateLimit ?? DEFAULT_RATE_LIMIT).perMinute;

  return async (request, clientAddress) => {
    const url = new URL(request.url);
    if (url.pathname === '/healthz' || url.pathname === '/health') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
      return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(
        'Layermetry MCP server. Connect an AI coding assistant to https://mcp.layermetry.com/mcp (Streamable HTTP, no login).\nSetup: https://github.com/layermetry/agent-tools\nDocs: https://layermetry.com/docs\n',
        { headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }
    if (url.pathname !== '/mcp') return new Response('Not found. The MCP endpoint is /mcp.\n', { status: 404, headers: { 'content-type': 'text/plain' } });

    const started = Date.now();
    const wait = limiter.take(clientAddress, started);
    if (wait > 0) {
      log({ severity: 'WARNING', message: 'mcp request', method: 'rate_limited', status: 429, durationMs: 0 });
      return jsonRpcError(429, `Too many requests from this address. The limit is ${perMinute} requests per minute. Try again in ${wait} seconds.`, {
        'retry-after': String(wait),
      });
    }

    let facts: RequestFacts = { method: request.method === 'POST' ? 'unparsed' : request.method, era: 'unknown' };
    let forward = request;
    let parsedBody: unknown;
    if (request.method === 'POST') {
      const body = await readLimited(request, MAX_REQUEST_BODY_BYTES);
      if ('tooLarge' in body) {
        log({ severity: 'WARNING', message: 'mcp request', method: 'too_large', status: 413, durationMs: Date.now() - started });
        return jsonRpcError(413, `The request is larger than ${MAX_REQUEST_BODY_BYTES / 1024} KiB, the most this server accepts.`);
      }
      try {
        parsedBody = JSON.parse(body.text);
      } catch {
        parsedBody = undefined; // the SDK answers a parse error itself
      }
      facts = factsOf(parsedBody, request);
      // The body was read here, so the SDK gets a copy with the same headers.
      forward = new Request(request.url, { method: 'POST', headers: request.headers, body: body.text });
    }

    const response = await mcp(forward, parsedBody === undefined ? undefined : { parsedBody });
    const outcome = facts.method === 'tools/call' ? await outcomeOf(response) : response.status < 400 ? 'ok' : 'http_error';
    log({
      severity: response.status >= 500 ? 'ERROR' : 'INFO',
      message: 'mcp request',
      method: facts.method,
      ...(facts.tool ? { tool: facts.tool } : {}),
      era: facts.era,
      status: response.status,
      outcome,
      durationMs: Date.now() - started,
    });
    return response;
  };
}

/** The address of the client: the last X-Forwarded-For entry on Cloud Run, the connection's address locally. */
export function clientAddressOf(req: IncomingMessage, trustForwardedFor: boolean): string {
  if (trustForwardedFor) {
    const header = req.headers['x-forwarded-for'];
    const value = Array.isArray(header) ? header.join(',') : header;
    const last = value?.split(',').map((s) => s.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export interface StartOptions extends ServiceOptions {
  port: number;
  /** "0.0.0.0" in a container, "127.0.0.1" on one's own computer. */
  listenHost: string;
}

/** Starts the service on a port. Resolves when it is listening. */
export async function startService(options: StartOptions): Promise<Server> {
  const handle = createServiceHandler(options);
  const log = options.log ?? ((entry: LogEntry) => process.stdout.write(`${JSON.stringify(entry)}\n`));
  const server = createServer(async (req, res) => {
    try {
      const response = await handle(toWebRequest(req), clientAddressOf(req, options.trustForwardedFor ?? false));
      await writeWebResponse(res, response);
    } catch (error) {
      // The stack goes to the log; the client gets no internals.
      log({ severity: 'ERROR', message: 'request failed', error: error instanceof Error ? error.stack : String(error) });
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Internal server error.');
    }
  });
  // A slow client cannot hold a connection open for long while sending its request.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  await new Promise<void>((resolve) => server.listen(options.port, options.listenHost, resolve));
  return server;
}

/** Reads the service settings from environment variables (see deploy/README.md). */
export function serviceOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): StartOptions {
  const number = (name: string, fallback: number) => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    port: number('PORT', 8080),
    listenHost: env.LISTEN_HOST ?? '0.0.0.0',
    publicHostnames: (env.ALLOWED_HOSTS ?? 'mcp.layermetry.com')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    rateLimit: { perMinute: number('RATE_LIMIT_PER_MINUTE', DEFAULT_RATE_LIMIT.perMinute), burst: number('RATE_LIMIT_BURST', DEFAULT_RATE_LIMIT.burst) },
    trustForwardedFor: env.TRUST_FORWARDED_FOR === '1',
  };
}
