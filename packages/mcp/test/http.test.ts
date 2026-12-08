import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
// Version 1 of the SDK speaks only the 2025 revisions, so it stands for the legacy
// clients that exist today.
import { Client as V1Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as V1Transport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createLayermetryMcpHandler, toNodeListener } from '../src/http.js';
import { testContext, textOf } from './helpers.js';

describe('hosted endpoint (Streamable HTTP, no sessions)', () => {
  it('answers a real MCP client through the web Request/Response handler', async () => {
    const handler = createLayermetryMcpHandler({ context: testContext(), allowedHostnames: ['layermetry.test', '127.0.0.1'] });
    // The client's requests go straight into the handler, the way a Next.js route
    // handler would receive them, without opening a port.
    const transport = new StreamableHTTPClientTransport(new URL('https://layermetry.test/mcp'), {
      fetch: (url, init) => handler(new Request(url, init)),
    });
    const client = new Client({ name: 'http-test', version: '1.0.0' });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(6);
    const text = textOf(await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'svelte', editor: 'image' } }));
    expect(text).toContain('npm install @layermetry/media-editor');
    await client.close();
  });

  it('keeps no session: two separate clients work in turn', async () => {
    const handler = createLayermetryMcpHandler({ context: testContext(), allowedHostnames: ['layermetry.test', '127.0.0.1'] });
    for (let i = 0; i < 2; i += 1) {
      const transport = new StreamableHTTPClientTransport(new URL('https://layermetry.test/mcp'), {
        fetch: (url, init) => handler(new Request(url, init)),
      });
      const client = new Client({ name: `client-${i}`, version: '1.0.0' });
      await client.connect(transport);
      expect((await client.listPrompts()).prompts).toHaveLength(7);
      await client.close();
    }
  });

  it('answers GET with 405, as allowed for a server without sessions', async () => {
    const handler = createLayermetryMcpHandler({ context: testContext(), allowedHostnames: ['layermetry.test', '127.0.0.1'] });
    const response = await handler(new Request('https://layermetry.test/mcp', { method: 'GET' }));
    expect(response.status).toBe(405);
  });

  it('works through a real Node HTTP server on a port', async () => {
    const server = createServer(toNodeListener(createLayermetryMcpHandler({ context: testContext(), allowedHostnames: ['layermetry.test', '127.0.0.1'] })));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const client = new Client({ name: 'port-test', version: '1.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
      const text = textOf(await client.callTool({ name: 'get_types', arguments: { name: 'EditorHandle' } }));
      expect(text).toContain('unmount');
      await client.close();
    } finally {
      server.close();
    }
  });
});

describe('both protocol eras on one endpoint (review S1)', () => {
  const makeHandler = () => createLayermetryMcpHandler({ context: testContext(), allowedHostnames: ['layermetry.test'] });

  it('a modern client (2026-07-28) connects with server/discover and calls a tool', async () => {
    const handler = makeHandler();
    const methods: string[] = [];
    const transport = new StreamableHTTPClientTransport(new URL('https://layermetry.test/mcp'), {
      fetch: async (url, init) => {
        methods.push(JSON.parse(String(init?.body ?? '{}')).method ?? '');
        return handler(new Request(url, init));
      },
    });
    const client = new Client({ name: 'modern', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    await client.connect(transport);
    expect(client.getProtocolEra()).toBe('modern');
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect(methods[0]).toBe('server/discover');
    expect(methods).not.toContain('initialize');
    expect((await client.listTools()).tools).toHaveLength(6);
    const text = textOf(await client.callTool({ name: 'get_types', arguments: { name: 'EditorHandle' } }));
    expect(text).toContain('unmount');
    await client.close();
  });

  it('answers a raw server/discover request with the 2026-07-28 revision', async () => {
    const handler = makeHandler();
    const response = await handler(
      new Request('https://layermetry.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'server/discover',
          params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'raw', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } },
        }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.supportedVersions).toContain('2026-07-28');
    expect(body.result.capabilities.tools).toEqual({ listChanged: false });
  });

  it('a legacy client (2025-11-25, SDK version 1) connects with initialize and calls a tool', async () => {
    const handler = makeHandler();
    const client = new V1Client({ name: 'legacy', version: '1.0.0' });
    await client.connect(new V1Transport(new URL('https://layermetry.test/mcp'), { fetch: (url, init) => handler(new Request(url, init)) }));
    expect(client.getServerVersion()?.name).toBe('layermetry');
    expect((await client.listTools()).tools).toHaveLength(6);
    const text = textOf(await client.callTool({ name: 'list_options', arguments: {} }));
    expect(text).toContain('| nextjs |');
    await client.close();
  });

  it('the version 2 client in its default legacy mode also connects', async () => {
    const handler = makeHandler();
    const client = new Client({ name: 'v2-legacy', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL('https://layermetry.test/mcp'), { fetch: (url, init) => handler(new Request(url, init)) }));
    expect(client.getProtocolEra()).toBe('legacy');
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    await client.close();
  });
});

describe('SDK types file', () => {
  it('get_types answers with a clear tool error when the types file is missing, without the file path', async () => {
    const handler = createLayermetryMcpHandler({ typesFile: '/nonexistent/secret-folder/sdk-types.json', allowedHostnames: ['layermetry.test'] });
    const transport = new StreamableHTTPClientTransport(new URL('https://layermetry.test/mcp'), {
      fetch: (url, init) => handler(new Request(url, init)),
    });
    const client = new Client({ name: 'types-test', version: '1.0.0' });
    await client.connect(transport);
    const result = await client.callTool({ name: 'get_types', arguments: { name: 'ImageEditorProps' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('SDK type declarations are not available on this server');
    expect(textOf(result)).not.toContain('secret-folder');
    const options = textOf(await client.callTool({ name: 'list_options', arguments: {} }));
    expect(options).toContain('SDK declarations: not available on this server');
    await client.close();
  });
});
