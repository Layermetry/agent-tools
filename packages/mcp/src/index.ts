// Public entry of @layermetry/mcp, including the handler for self-hosting the server.

export {
  createLayermetryMcpServer,
  createLayermetryContext,
  listOptionsText,
  SERVER_INSTRUCTIONS,
  type LayermetryMcpOptions,
  type LayermetryContext,
} from './server.js';
export { createLayermetryMcpHandler, toNodeListener, type McpRequestHandler, type LayermetryHttpOptions } from './http.js';
export { DocsStore, type DocsStoreOptions } from './docs-store.js';
export { FRAMEWORKS, EDITORS, FEATURES, type Framework, type EditorChoice, type Feature } from './catalog.js';
export {
  createServiceHandler,
  startService,
  serviceOptionsFromEnv,
  RateLimiter,
  type ServiceOptions,
  type StartOptions,
  type LogEntry,
} from './service.js';
