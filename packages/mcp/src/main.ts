#!/usr/bin/env node
// The entry point of the hosted service's container (deploy/Dockerfile).
// Settings come from environment variables; see serviceOptionsFromEnv in service.ts
// and deploy/README.md.

import { serviceOptionsFromEnv, startService } from './service.js';

const options = serviceOptionsFromEnv();
const server = await startService(options);
process.stdout.write(
  `${JSON.stringify({ severity: 'INFO', message: 'listening', port: options.port, hosts: options.publicHostnames, rateLimit: options.rateLimit })}\n`,
);

// Cloud Run sends SIGTERM before it stops a container. Requests in progress finish;
// no new ones are taken.
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
});
