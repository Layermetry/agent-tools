// Shared test helpers: a connected MCP client, and a check of imported names.

import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { codeBlocks } from '../src/markdown.js';
import { createLayermetryContext, createLayermetryMcpServer, type LayermetryMcpOptions } from '../src/server.js';
import { docsSiteFetch } from './docs-site.js';
import { TypesStore, type TypePackage } from '../src/types-store.js';

/** A server context that reads the docs from the test docs site (see docs-site.ts). */
export function testContext() {
  return createLayermetryContext({ fetch: docsSiteFetch().fn });
}

/** A real MCP client connected to a real server through an in-memory pipe. */
export async function connect(options: LayermetryMcpOptions = { context: testContext() }) {
  const server = createLayermetryMcpServer(options);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, server };
}

export function textOf(result: unknown): string {
  const content = (result as { content: Array<{ type: string; text?: string }> }).content;
  return content.map((c) => c.text ?? '').join('\n');
}

export interface ImportUse {
  specifier: string;
  name: string;
}

/**
 * Finds every name imported from a @layermetry package in the code blocks of a guide:
 *   import { VideoEditor, type X } from '@layermetry/video-editor/react';
 *   import('@layermetry/image-editor/react').then((mod) => mod.ImageEditor)
 */
export function layermetryImports(markdown: string): ImportUse[] {
  const uses: ImportUse[] = [];
  for (const block of codeBlocks(markdown)) {
    for (const match of block.code.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](@layermetry\/[^'"]+)['"]/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
        if (name) uses.push({ specifier: match[2], name });
      }
    }
    for (const match of block.code.matchAll(/import\(\s*['"](@layermetry\/[^'"]+)['"]\s*\)\s*\.then\(\s*\(?(\w+)\)?\s*=>\s*\2\.(\w+)/g)) {
      uses.push({ specifier: match[1], name: match[3] });
    }
  }
  return uses;
}

const types = new TypesStore();

/** Returns the imports that the published types of that package and entry do not export. */
export function missingExports(uses: ImportUse[]): ImportUse[] {
  return uses.filter((use) => {
    const match = /^@layermetry\/(image-editor|video-editor|media-editor)(\/react|\/embed)?$/.exec(use.specifier);
    if (!match) return false;
    const entry = match[2] === '/react' ? 'react' : '';
    return !types.entryExports(match[1] as TypePackage, entry).has(use.name);
  });
}
