// The MCP endpoint over Streamable HTTP, without sessions, for both protocol eras.
//
// Two kinds of client reach this endpoint:
// - Modern clients (MCP revision 2026-07-28). They send no greeting. Every request
//   carries its revision in a "_meta" field, and the first request is usually
//   "server/discover".
// - Legacy clients (revision 2025-11-25 and older). They start with an "initialize"
//   greeting and then send their requests.
// The SDK's createMcpHandler tells the two apart for each request and answers both from
// the same server definition, so the two eras cannot drift apart.
//
// Why without sessions: Cloud Run may send two requests from the same assistant to two
// different containers. A session kept in memory in one container would be missing in
// the other. Every tool here is a read-only lookup, so nothing needs to be remembered
// between requests, and each request gets a fresh server. The docs cache lives in the
// shared "context", so a page fetched once is reused by later requests.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import {
  createMcpHandler,
  localhostAllowedHostnames,
  originValidationResponse,
  validateHostHeader,
  type McpHandlerRequestOptions,
} from '@modelcontextprotocol/server';
import { createLayermetryContext, createLayermetryMcpServer, type LayermetryMcpOptions } from './server.js';

export type McpRequestHandler = (request: Request, options?: McpHandlerRequestOptions) => Promise<Response>;

/** The largest request body accepted. Tool arguments are at most 200 characters each. */
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;

export interface LayermetryHttpOptions extends LayermetryMcpOptions {
  /**
   * Host names (without a port) that requests may be addressed to, for example
   * "mcp.layermetry.com". Any other Host header is refused with 403. This stops DNS
   * rebinding: a web page on another site that points its own domain name at a
   * server's address to reach it from a visitor's browser.
   * Default: the localhost names only.
   */
  allowedHostnames?: string[];
  /**
   * Host names allowed in an Origin header. Browsers send Origin; command-line
   * assistants do not, and a request without Origin is accepted. Default: the
   * same list as allowedHostnames.
   */
  allowedOriginHostnames?: string[];
  /** Called with errors the SDK reports outside a response, for the server log. */
  onError?: (error: Error) => void;
}

/**
 * Returns a function that answers one MCP request (a web Request) with a web Response.
 */
export function createLayermetryMcpHandler(options: LayermetryHttpOptions = {}): McpRequestHandler {
  const context = options.context ?? createLayermetryContext(options);
  const hostnames = options.allowedHostnames ?? localhostAllowedHostnames();
  const originHostnames = options.allowedOriginHostnames ?? hostnames;
  const mcp = createMcpHandler(() => createLayermetryMcpServer({ ...options, context }), {
    // Legacy clients are served statelessly: one fresh server per request. GET and
    // DELETE (the 2025 session operations) are answered with 405.
    legacy: 'stateless',
    // responseMode stays at the default, 'auto': a modern request gets one plain JSON
    // answer unless a tool sends a message before its result, which ours never do.
    // ('json' would do the same here, but the SDK prints a warning for it on start.)
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    // A "subscriptions/listen" request keeps a connection open to hear about list
    // changes. Our lists never change (the server says so with listChanged: false),
    // so a well-behaved client never asks. This cap keeps a misbehaving one from
    // holding many connections open on one container.
    maxSubscriptions: 16,
    onerror: options.onError,
  });
  return async (request, requestOptions) => {
    const rejected = hostRejection(request, hostnames) ?? originValidationResponse(request, originHostnames);
    if (rejected) return rejected;
    return mcp.fetch(request, requestOptions);
  };
}

/**
 * Checks the Host header against the allowed host names, and answers 403 when it does
 * not match. A Request made inside the process (for example in a test, or by a
 * framework that passes web Requests) can have no Host header; then the host of its
 * URL is checked instead. Over real HTTP the Host header is always present, and the
 * URL is built from it.
 */
function hostRejection(request: Request, hostnames: string[]): Response | undefined {
  const host = request.headers.get('host') ?? new URL(request.url).host;
  const result = validateHostHeader(host, hostnames);
  if (result.ok) return undefined;
  return Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message: 'This server does not answer requests for that host name.' }, id: null },
    { status: 403 },
  );
}

/** Turns a Node request into a web Request. The body is streamed, not read here. */
export function toWebRequest(req: IncomingMessage): Request {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else if (value !== undefined) headers.set(key, value);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    // Node requires this when a request body is a stream.
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit);
}

/** Writes a web Response to a Node response, chunk by chunk. */
export async function writeWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
  }
  res.end();
}

/** Adapts a web handler to Node's http module, for local testing on one's own computer. */
export function toNodeListener(handler: (request: Request) => Promise<Response>, path = '/mcp') {
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== path) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end(`Not found. The MCP endpoint is ${path}.`);
        return;
      }
      await writeWebResponse(res, await handler(toWebRequest(req)));
    } catch (error) {
      // The details go to the server log only. An error message can hold file system
      // paths or other internals, which a public endpoint must not show.
      process.stderr.write(`Layermetry MCP request failed: ${error instanceof Error ? error.stack : String(error)}\n`);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Internal server error.');
    }
  };
}
