#!/usr/bin/env node
// Starts the server on this computer, for development and tests.
//
// Users do not run this. They connect their assistant to the hosted server at
// https://mcp.layermetry.com/mcp (see service.ts and deploy/).
//
//   node dist/bin.js               stdio, for a local MCP client during development
//   node dist/bin.js --http 8787   Streamable HTTP at http://localhost:8787/mcp, with the
//                                  same protections as the hosted service (service.ts)
//
// Nothing may be printed to stdout in stdio mode: stdout carries the protocol, so a
// stray log line would break the connection. Messages go to stderr.

import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createLayermetryContext, createLayermetryMcpServer } from './server.js';
import { startService } from './service.js';

const args = process.argv.slice(2);
const httpIndex = args.indexOf('--http');

if (args.includes('--help') || args.includes('-h')) {
  process.stderr.write('Usage: layermetry-mcp [--http <port>]\n');
  process.exit(0);
}

if (httpIndex >= 0) {
  // The port is read only when the next argument is a number, so "--http --other"
  // does not try to listen on port NaN.
  const next = args[httpIndex + 1];
  const port = next !== undefined && /^\d+$/.test(next) ? Number(next) : 8787;
  // Bound to the loopback address only, and the default host list accepts only the
  // localhost names, so a web page cannot reach this server through DNS rebinding.
  // Log lines go to stderr here, so this mode matches stdio mode: stdout stays quiet.
  await startService({ port, listenHost: '127.0.0.1', log: (entry) => process.stderr.write(`${JSON.stringify(entry)}\n`) });
  process.stderr.write(`Layermetry MCP listening on http://localhost:${port}/mcp\n`);
} else {
  // serveStdio answers both eras: a modern client's "server/discover" and a legacy
  // client's "initialize". It calls the factory once per connection.
  const context = createLayermetryContext();
  serveStdio(() => createLayermetryMcpServer({ context }));
}
