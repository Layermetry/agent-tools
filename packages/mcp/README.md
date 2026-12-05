# @layermetry/mcp (server source)

This folder is the source code of the Layermetry MCP server that runs at
`https://mcp.layermetry.com/mcp`. It is marked `"private": true` and is not published
to npm: users connect to the hosted server. How to connect an assistant, and what the
server receives, is in the [repository README](../../README.md). How to deploy it is in
[`deploy/README.md`](../../deploy/README.md).

## Files

| File | What it does |
| --- | --- |
| `src/server.ts` | The server: its instructions, six tools and two prompts. |
| `src/http.ts` | The MCP endpoint over Streamable HTTP, without sessions, for both protocol revisions (`2026-07-28` and `2025-11-25`). Host and Origin checks. |
| `src/service.ts` | The public service around it: routes (`/mcp`, `/healthz`, `/health`), the per-client rate limit, the 64 KiB size limit, and the log line per request. |
| `src/main.ts` | The container's entry point. Reads its settings from environment variables. |
| `src/bin.ts` | Local development: `--http <port>` runs the service on 127.0.0.1; without it, stdio. |
| `src/docs-store.ts` | Reads the live docs: pages, `llms.txt`, `llms-full.txt`. Timeouts, the 15-minute memory cache, the pause after repeated failures, and the "could not be reached" errors. |
| `src/full-text.ts` | Splits `llms-full.txt` into its pages, for search. |
| `src/types-store.ts` | Looks up declarations in `generated/sdk-types.json`. |
| `src/setup-guide.ts`, `src/feature-guide.ts`, `src/angular-setup.ts` | Build the setup and feature guides from docs sections. |
| `src/markdown.ts`, `src/search.ts`, `src/catalog.ts` | Markdown helpers, the search index, and the list of frameworks, packages and features. |
| `scripts/fetch-sdk-types.mjs` | Downloads the published SDK type files into `generated/sdk-types.json`. The Docker build runs it. |
| `scripts/ensure-test-data.mjs` | Downloads the files the tests need, if they are missing. |

`generated/` and `.test-docs/` are ignored by git. No copy of the docs or the types is
committed.

## Commands

```bash
npm run build          # compile to dist/
npm test               # build, download test data if missing, run the tests
npm run test:refresh   # download the test data again, then run the tests
npm run types          # download the SDK type files for a local server
node dist/bin.js --http 8787
```
