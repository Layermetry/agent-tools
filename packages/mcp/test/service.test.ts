// The public service around the MCP endpoint (service.ts): routes, host and origin
// checks, the rate limit, the size limit, and what is written to the log.

import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { clientAddressOf, createServiceHandler, RateLimiter, serviceOptionsFromEnv, startService, type LogEntry } from '../src/service.js';
import { testContext, textOf } from './helpers.js';

const BASE = 'https://mcp.layermetry.com';

function service(extra: Parameters<typeof createServiceHandler>[0] = {}) {
  const logs: LogEntry[] = [];
  const handle = createServiceHandler({ context: testContext(), publicHostnames: ['mcp.layermetry.com'], log: (e) => logs.push(e), ...extra });
  return { handle, logs };
}

function rpc(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', host: 'mcp.layermetry.com', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } };

describe('routes', () => {
  it('/healthz and /health answer ok to GET, and 405 to POST', async () => {
    const { handle } = service();
    for (const path of ['/healthz', '/health']) {
      const ok = await handle(new Request(`${BASE}${path}`), '1.1.1.1');
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ status: 'ok' });
      expect((await handle(new Request(`${BASE}${path}`, { method: 'POST', body: 'x' }), '1.1.1.1')).status).toBe(405);
    }
  });

  it('/ says what the address is; other paths are 404', async () => {
    const { handle } = service();
    expect(await (await handle(new Request(`${BASE}/`), '1.1.1.1')).text()).toContain('https://mcp.layermetry.com/mcp');
    expect((await handle(new Request(`${BASE}/admin`), '1.1.1.1')).status).toBe(404);
  });
});

describe('host and origin checks', () => {
  it('accepts mcp.layermetry.com and localhost, refuses another host with 403', async () => {
    const { handle } = service();
    expect((await handle(rpc(INIT), '1.1.1.1')).status).toBe(200);
    expect((await handle(rpc(INIT, { host: 'localhost:8787' }), '1.1.1.1')).status).toBe(200);
    expect((await handle(rpc(INIT, { host: 'evil.example' }), '1.1.1.1')).status).toBe(403);
  });

  it('refuses a browser Origin from another site, accepts none and our own', async () => {
    const { handle } = service();
    expect((await handle(rpc(INIT, { origin: 'https://evil.example' }), '1.1.1.1')).status).toBe(403);
    expect((await handle(rpc(INIT, { origin: 'https://mcp.layermetry.com' }), '1.1.1.1')).status).toBe(200);
  });
});

describe('rate limit', () => {
  it('answers 429 with Retry-After once a client has used its burst, and other clients are not affected', async () => {
    const { handle, logs } = service({ rateLimit: { perMinute: 60, burst: 3 } });
    for (let i = 0; i < 3; i += 1) expect((await handle(rpc(INIT), '203.0.113.7')).status).toBe(200);
    const limited = await handle(rpc(INIT), '203.0.113.7');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const body = await limited.json();
    expect(body.error.message).toMatch(/Too many requests from this address\. The limit is 60 requests per minute\. Try again in \d+ seconds\./);
    expect((await handle(rpc(INIT), '198.51.100.9')).status).toBe(200);
    expect(logs.some((e) => e.status === 429)).toBe(true);
  });

  it('tokens come back over time', () => {
    const limiter = new RateLimiter({ perMinute: 60, burst: 1 });
    expect(limiter.take('a', 0)).toBe(0);
    expect(limiter.take('a', 10)).toBeGreaterThan(0);
    expect(limiter.take('a', 1010)).toBe(0); // one token per second
  });

  it('forgets clients whose bucket is full again', () => {
    const limiter = new RateLimiter({ perMinute: 60, burst: 2 });
    limiter.take('a', 0);
    limiter.take('b', 0);
    expect(limiter.size).toBe(2);
    limiter.take('c', 120_000);
    expect(limiter.size).toBe(1);
  });
});

describe('request size limit', () => {
  it('refuses a body over 64 KiB with 413, by its declared length or by its real size', async () => {
    const { handle } = service();
    const big = JSON.stringify({ ...INIT, padding: 'x'.repeat(70 * 1024) });
    expect((await handle(rpc(big, { 'content-length': String(big.length) }), '1.1.1.1')).status).toBe(413);
    expect((await handle(rpc(big), '1.1.1.1')).status).toBe(413);
  });
});

describe('logging', () => {
  it('logs the method, tool, era, status, outcome and duration, and never the arguments, the answer or the address', async () => {
    const { handle, logs } = service();
    const secret = 'video/frameworks/nextjs';
    const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_doc', arguments: { path: secret, section: 'SECRET-SECTION-MARKER' } } };
    const response = await handle(rpc(call, { 'mcp-protocol-version': '2025-11-25' }), '203.0.113.42');
    expect(response.status).toBe(200);
    const entry = logs.find((e) => e.method === 'tools/call')!;
    expect(entry).toMatchObject({ severity: 'INFO', message: 'mcp request', method: 'tools/call', tool: 'read_doc', era: 'legacy', status: 200, outcome: 'tool_error' });
    expect(typeof entry.durationMs).toBe('number');
    const all = JSON.stringify(logs);
    expect(all).not.toContain('SECRET-SECTION-MARKER');
    expect(all).not.toContain(secret);
    expect(all).not.toContain('203.0.113.42');
    expect(all).not.toContain('Configuration'); // nothing from the answer either
  });

  it('logs an unknown tool or method by a fixed word, not by what the client sent', async () => {
    const { handle, logs } = service();
    await handle(rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'DROP TABLE users', arguments: {} } }), '1.1.1.1');
    await handle(rpc({ jsonrpc: '2.0', id: 4, method: 'evil/<script>', params: {} }), '1.1.1.1');
    const all = JSON.stringify(logs);
    expect(all).not.toContain('DROP TABLE');
    expect(all).not.toContain('<script>');
    expect(logs.map((e) => e.tool ?? e.method)).toEqual(['unknown', 'other']);
  });

  it('marks a modern (2026-07-28) request as modern', async () => {
    const { handle, logs } = service();
    const discover = {
      jsonrpc: '2.0',
      id: 1,
      method: 'server/discover',
      params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'raw', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } },
    };
    const response = await handle(rpc(discover, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' }), '1.1.1.1');
    expect(response.status).toBe(200);
    expect(logs[0]).toMatchObject({ method: 'server/discover', era: 'modern', outcome: 'ok' });
  });
});

describe('client address', () => {
  const req = (xff: string | undefined) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '10.0.0.1' } }) as never;
  it('on Cloud Run uses the last X-Forwarded-For entry, which a client cannot set', () => {
    expect(clientAddressOf(req('6.6.6.6, 203.0.113.5'), true)).toBe('203.0.113.5');
  });
  it('locally uses the connection address and ignores the header', () => {
    expect(clientAddressOf(req('6.6.6.6'), false)).toBe('10.0.0.1');
  });
});

describe('settings from the environment', () => {
  it('reads the port, hosts and limits, with safe defaults', () => {
    const options = serviceOptionsFromEnv({ PORT: '9000', ALLOWED_HOSTS: 'mcp.layermetry.com, X.run.app', RATE_LIMIT_PER_MINUTE: '30', TRUST_FORWARDED_FOR: '1' });
    expect(options).toMatchObject({ port: 9000, publicHostnames: ['mcp.layermetry.com', 'x.run.app'], rateLimit: { perMinute: 30, burst: 60 }, trustForwardedFor: true });
    expect(serviceOptionsFromEnv({})).toMatchObject({ port: 8080, publicHostnames: ['mcp.layermetry.com'], trustForwardedFor: false });
  });
});

describe('a real port', () => {
  const servers: Array<{ close: () => void }> = [];
  afterAll(() => servers.forEach((s) => s.close()));

  it('a modern client connects through startService and calls a tool', async () => {
    const server = await startService({ port: 0, listenHost: '127.0.0.1', context: testContext(), log: () => {} });
    servers.push(server);
    const { port } = server.address() as AddressInfo;
    const client = new Client({ name: 'port', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)));
    const text = textOf(await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'svelte', editor: 'image' } }));
    expect(text).toContain('npm install @layermetry/image-editor');
    await client.close();
  });
});
