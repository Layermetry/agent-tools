// The MCP server: its instructions, tools and prompts.
//
// Users reach it at https://mcp.layermetry.com/mcp, over Streamable HTTP, with one
// fresh server per request (see http.ts and service.ts). For local development it
// also runs over stdio (see bin.ts). Every server shares one "context" (docs store,
// types store, search index), so pages read from the docs site are reused between
// requests.

import { readFileSync } from 'node:fs';
import { McpServer, completable } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ADDONS,
  DEFAULT_PACKAGE,
  EDITORS,
  EDITOR_PACKAGES,
  PACKAGE_NAMES,
  FEATURES,
  FEATURE_INFO,
  FRAMEWORKS,
  FRAMEWORK_INFO,
  STARTERS,
  docsUrl,
  frameworkDocsUrl,
  MOBILE_APP_MESSAGE,
  MOBILE_APP_SIGNS,
  type DocsEditor,
  type EditorChoice,
  type Feature,
  type Framework,
} from './catalog.js';
import { DocsStore, DocsUnavailableError, type DocsStoreOptions, type FullText } from './docs-store.js';
import { buildFeatureGuide } from './feature-guide.js';
import { cleanForAssistant, compact, findSection, introOf, outline, parseSectionPath, textPart } from './markdown.js';
import { SearchIndex } from './search.js';
import { buildSetupGuide } from './setup-guide.js';
import { TYPE_PACKAGES, TypesStore, TypesUnavailableError, type TypePackage } from './types-store.js';
import { registerOverviewPrompt, SERVER_INSTRUCTIONS } from './overview.js';
import { registerWorkflowPrompts } from './workflow-prompts.js';

const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export { SERVER_INSTRUCTIONS } from './overview.js';

export interface LayermetryContextOptions extends DocsStoreOptions {
  /** The SDK types file (see scripts/fetch-sdk-types.mjs). Default: generated/sdk-types.json. */
  typesFile?: string;
}

export interface LayermetryMcpOptions extends LayermetryContextOptions {
  /** Shares caches between servers, for example one server per HTTP request. */
  context?: LayermetryContext;
}

export interface LayermetryContext {
  docs: DocsStore;
  types: TypesStore;
  /** The search index over every docs page, rebuilt when the docs text changes. */
  searchIndex(): Promise<{ index: SearchIndex; fullText: FullText }>;
}

export function createLayermetryContext(options: LayermetryContextOptions = {}): LayermetryContext {
  const docs = new DocsStore(options);
  const types = new TypesStore(options.typesFile);
  let built: { index: SearchIndex; pages: FullText['pages'] } | null = null;
  return {
    docs,
    types,
    // The index is built on first use, because it takes a moment (it reads about
    // 11 MB of Markdown) and most sessions never search. It is built again only when
    // the docs site sends a changed llms-full.txt.
    async searchIndex() {
      const fullText = await docs.getFullText();
      if (!built || built.pages !== fullText.pages) built = { index: new SearchIndex(fullText.pages), pages: fullText.pages };
      return { index: built.index, fullText };
    },
  };
}

/** How long a client may cache the tool and prompt lists (revision 2026-07-28 only). */
const LIST_CACHE_MS = 15 * 60 * 1000;

/** The size of one part when read_doc returns exact text (full: true). */
export const READ_PART_CHARS = 40_000;
/** The size read_doc aims for when it shortens a page or section (the default). */
const READ_SHORT_CHARS = 15_000;
/** The longest list of sections read_doc shows. A page with hundreds of headings stays readable. */
const OUTLINE_CHARS = 12_000;

function limitOutline(list: string): string {
  if (list.length <= OUTLINE_CHARS) return list;
  const cut = list.slice(0, OUTLINE_CHARS);
  const shown = cut.slice(0, cut.lastIndexOf('\n'));
  const hidden = list.slice(shown.length).split('\n').filter(Boolean).length;
  return `${shown}\n- (${hidden} more headings not listed. Ask for a parent section to see its subsections.)`;
}

/** The longest free text any tool or prompt accepts. */
const MAX_TEXT = 200;

/**
 * Shows a piece of user input inside an error message, cut short. Long input is never
 * echoed back whole: it would only cost the assistant tokens, and it could carry text
 * that pretends to be instructions.
 */
function quote(input: string): string {
  const clean = input.replace(/[\r\n\t]+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

/**
 * The longest answer any tool gives. Claude Code saves a tool answer longer than 50,000
 * characters to a file, which Claude must then read in a second step (review N9). Every
 * tool aims far lower; this is the last guard.
 */
export const MAX_ANSWER_CHARS = 45_000;

function text(body: string, isError = false): ToolResult {
  const cut =
    body.length > MAX_ANSWER_CHARS
      ? `${body.slice(0, MAX_ANSWER_CHARS - 200)}\n\n(Cut at ${MAX_ANSWER_CHARS.toLocaleString('en-US')} characters to keep this answer readable.)`
      : body;
  return { content: [{ type: 'text', text: cut }], ...(isError ? { isError: true } : {}) };
}

/**
 * Runs a tool and turns the two expected failures into tool errors with a plain
 * message: the docs site cannot be reached, or the types file is missing. A tool
 * error (isError: true) reaches the assistant as text it can read and explain.
 * Any other failure is a bug; its details go to the server log, and the assistant
 * gets a short message without internals such as file paths.
 */
function guarded<A>(name: string, run: (args: A) => Promise<ToolResult>): (args: A) => Promise<ToolResult> {
  return async (args: A) => {
    try {
      return await run(args);
    } catch (error) {
      if (error instanceof DocsUnavailableError || error instanceof TypesUnavailableError) return text(error.message, true);
      process.stderr.write(`${JSON.stringify({ severity: 'ERROR', message: 'tool failed', tool: name, error: error instanceof Error ? error.stack : String(error) })}\n`);
      return text(`The ${name} tool failed with an internal error. Try again, or use another tool.`, true);
    }
  };
}

const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const frameworkSchema = z
  .enum(FRAMEWORKS, {
    error: () =>
      `Supported frameworks: ${FRAMEWORKS.join(', ')}. Use "javascript" for a web page without one of these frameworks. For a mobile app (${MOBILE_APP_SIGNS}), install nothing and tell the developer: "${MOBILE_APP_MESSAGE}"`,
  })
  .describe(
    'The app\'s framework. react-19 and react-18 are plain React apps (for example Vite). nextjs covers the App Router and the Pages Router. javascript is plain HTML or any other build tool. None of them is for a mobile app such as React Native.',
  );

const editorChoiceSchema = z
  .enum(EDITORS, { error: () => 'editor must be "image", "video" or "both".' })
  .describe('"image" for the image editor, "video" for the video editor, "both" for both in one app.');

const DOCS_EDITORS = ['image', 'video'] as const;

const packageSchema = z.enum(PACKAGE_NAMES, {
  error: () => `package must be one of: ${PACKAGE_NAMES.join(', ')}.`,
});

const docsEditorSchema = z
  .enum(DOCS_EDITORS, { error: () => 'editor must be "image" or "video".' })
  .describe('The editor the feature is for.');

export function listOptionsText(types = new TypesStore()): string {
  const out: string[] = ['# Layermetry editor options', ''];
  if (types.available()) {
    const versions = TYPE_PACKAGES.map((short) => {
      const pkg = types.package(short);
      return `${pkg.name}@${pkg.version}`;
    });
    out.push(`SDK declarations on this server (npm "latest" on ${types.generatedAt().slice(0, 10)}): ${versions.join(', ')}.`, '');
  } else {
    out.push('SDK declarations: not available on this server right now, so get_types cannot answer.', '');
  }
  out.push('## Frameworks', '');
  out.push('Each framework has a guide for both editors.', '');
  out.push(`Mobile apps (${MOBILE_APP_SIGNS}): there is no guide. Install nothing, and tell the developer: "${MOBILE_APP_MESSAGE}"`, '');
  out.push('| framework | name | how the editor is placed | how to recognise it | image docs | video docs |');
  out.push('| --- | --- | --- | --- | --- | --- |');
  for (const id of FRAMEWORKS) {
    const info = FRAMEWORK_INFO[id];
    out.push(
      `| ${id} | ${info.label} | ${info.route === 'react-component' ? 'React component' : 'custom element or mount function'} | ${info.detect} | ${frameworkDocsUrl('image', id)} | ${frameworkDocsUrl('video', id)} |`,
    );
  }
  out.push('');
  out.push('## Editor packages (install exactly one)', '');
  const all = EDITOR_PACKAGES.both;
  out.push(
    `- Default: \`npm install ${DEFAULT_PACKAGE}\`, with both editors. It is the package of the docs, the quickstarts and the starters. React: ${all.components.join(', ')} from ${all.reactImport}. Other frameworks: ${all.tags.map((t) => `<${t}>`).join(', ')}, or ${all.mountFunctions.join(', ')}.`,
  );
  for (const choice of ['video', 'image'] as const) {
    const pkg = EDITOR_PACKAGES[choice];
    out.push(
      `- Only the ${choice} editor, a smaller download: \`npm install ${pkg.name}\`. React: ${pkg.components.join(', ')} from ${pkg.reactImport}. Other frameworks: ${pkg.tags.map((t) => `<${t}>`).join(', ')}, or ${pkg.mountFunctions.join(', ')}.`,
    );
  }
  out.push(
    '',
    'If package.json already lists one of them, keep it and pass it to get_setup_guide as `package`. They register the same tag names, so two of them in one app conflict.',
    '',
  );
  out.push('## Add-ons', '');
  for (const addon of ADDONS) out.push(`- ${addon.name} (${addon.editors.join(' and ')} editor): ${addon.summary} Docs: ${addon.docs}`);
  out.push('', '## Starters (each creates a new app)', '');
  for (const s of STARTERS) {
    out.push(`- \`npx ${s.name} ${s.defaultFolder}\`: ${s.editor} editor, for ${s.frameworks.join(' and ')}. Licence key in ${s.envName}. Opens at ${s.devUrl}.`);
  }
  out.push('', '## Features (for get_feature_guide)', '');
  for (const id of FEATURES) {
    const f = FEATURE_INFO[id];
    out.push(`- ${id}: ${f.summary}${f.editors.length === 1 ? ` (${f.editors[0]} editor only)` : ''}`);
  }
  out.push('', '## Licence key', '', 'Every editor needs a licence key: https://layermetry.com/docs/video/license-keys');
  return out.join('\n');
}

export function createLayermetryMcpServer(options: LayermetryMcpOptions = {}): McpServer {
  const context = options.context ?? createLayermetryContext(options);
  const { docs, types } = context;

  const server = new McpServer(
    { name: 'layermetry', title: 'Layermetry editor docs', version: VERSION },
    {
      instructions: SERVER_INSTRUCTIONS,
      // listChanged: false, because the tools and prompts never change while the
      // server runs (review N6). A new list arrives only with a new deploy.
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      // On revision 2026-07-28 a client may cache these lists. Fifteen minutes is short
      // enough that a deploy with a changed tool reaches every client the same hour.
      cacheHints: {
        'server/discover': { ttlMs: LIST_CACHE_MS, cacheScope: 'public' },
        'tools/list': { ttlMs: LIST_CACHE_MS, cacheScope: 'public' },
        'prompts/list': { ttlMs: LIST_CACHE_MS, cacheScope: 'public' },
      },
    },
  );

  server.registerTool(
    'list_options',
    {
      title: 'Get started with SDK options',
      description:
        'See which frameworks, editors, packages, starters and features Layermetry offers.',
      inputSchema: z.object({}),
      annotations: ANNOTATIONS,
    },
    guarded('list_options', async () => text(listOptionsText(types))),
  );

  server.registerTool(
    'get_setup_guide',
    {
      title: 'Get started with one framework',
      description: 'Get step-by-step setup code for adding the editor to one framework. It covers the package, licence, mount and cleanup.',
      inputSchema: z.object({
        framework: frameworkSchema,
        editor: editorChoiceSchema,
        package: packageSchema
          .optional()
          .describe(
            `The editor package. Default: ${DEFAULT_PACKAGE}, which holds both editors. Pass the package that package.json already lists, or @layermetry/video-editor or @layermetry/image-editor for a smaller app that needs only that editor.`,
          ),
      }),
      annotations: ANNOTATIONS,
    },
    guarded('get_setup_guide', async ({ framework, editor, package: packageName }) => {
      const guide = await buildSetupGuide(docs, framework as Framework, editor as EditorChoice, packageName);
      if (guide.refused) return text(guide.text, true);
      return text(`${guide.text}\n\n${docs.sourceLine()}`);
    }),
  );

  server.registerTool(
    'get_feature_guide',
    {
      title: 'Customise the editor',
      description: 'Get instructions for one editor feature. Pass a framework to use its examples when available.',
      inputSchema: z.object({
        feature: z.enum(FEATURES, { error: () => `feature must be one of: ${FEATURES.join(', ')}.` }).describe('The feature.'),
        editor: docsEditorSchema,
        framework: frameworkSchema.optional().describe('The app\'s framework, for code written for it. Leave out for the general (React) version.'),
        package: packageSchema
          .optional()
          .describe(`The editor package the app already uses. Default: ${DEFAULT_PACKAGE}.`),
      }),
      annotations: ANNOTATIONS,
    },
    guarded('get_feature_guide', async ({ feature, editor, framework, package: packageName }) => {
      const guide = await buildFeatureGuide(docs, types, feature as Feature, editor as DocsEditor, framework as Framework | undefined, packageName);
      const source = guide.sources.length ? `\n\n${docs.sourceLine()}` : '';
      return text(`${guide.text}${source}`, Boolean(guide.refused));
    }),
  );

  server.registerTool(
    'search_docs',
    {
      title: 'Look up docs sections',
      description:
        'Search the Layermetry docs for an option, error or task. Each result names a page and section for read_doc.',
      inputSchema: z.object({
        query: z.string().min(2).max(MAX_TEXT).describe('Words to look for, for example "export progress event" or "License Validation Failed".'),
        editor: docsEditorSchema.optional().describe('Only sections for this editor.'),
      }),
      annotations: ANNOTATIONS,
    },
    guarded('search_docs', async ({ query, editor }) => {
      const { index, fullText } = await context.searchIndex();
      const hits = index.search(query, { editor, limit: 8 });
      if (hits.length === 0) return text(`No docs section matches "${quote(query)}". Try other words, or call list_options.`);
      const lines = [`# Docs sections for "${query}"`, ''];
      hits.forEach((hit, i) => {
        lines.push(`${i + 1}. ${hit.trail}`);
        lines.push(`   read_doc path: "${hit.path}"${hit.isIntro ? '' : `, section: "${hit.trail}"`}`);
        lines.push(`   ${docsUrl(hit.path)}`);
        lines.push(`   ${hit.snippet}`);
        lines.push('');
      });
      lines.push(docs.sourceLine(fullText));
      return text(lines.join('\n'));
    }),
  );

  server.registerTool(
    'read_doc',
    {
      title: 'Read a docs page or section',
      description:
        'Read a Layermetry docs page or section as Markdown. Long pages show their headings first. Use full: true and the returned offset for the exact text in 40,000-character parts.',
      inputSchema: z.object({
        path: z.string().min(1).max(MAX_TEXT).describe('The page path, for example "video/frameworks/nextjs" or "image/reference/options". A full docs link also works.'),
        section: z.string().max(MAX_TEXT).optional().describe('A heading, or a path of headings joined with " > ".'),
        full: z
          .boolean()
          .optional()
          .describe(`true returns the exact text, with complete example files, in parts of up to ${READ_PART_CHARS.toLocaleString('en-US')} characters. Default: a shortened version of about 15,000 characters.`),
        offset: z
          .number()
          .int()
          .min(0)
          .max(10_000_000)
          .optional()
          .describe('With full: true, where to start reading, in characters. Use the offset that the previous part names. Default: 0.'),
      }),
      annotations: ANNOTATIONS,
    },
    guarded('read_doc', async ({ path, section, full, offset }) => {
      const page = await docs.getPage(path);
      if (!page) {
        const canonical = docs.normalisePath(path);
        // An invalid path (for example "../x" or "__proto__") was never fetched, and
        // nothing else is fetched for it here either.
        if (!canonical) return text('There is no such docs page. A page path looks like "video/frameworks/nextjs". Call search_docs to find the right page.', true);
        // The page list is only a help here, so an unreachable list is not an error.
        const index = await docs.getIndex().catch(() => []);
        const wanted = canonical.split('/').pop() ?? '';
        const close = index.filter((e) => e.path.includes(wanted)).slice(0, 10);
        return text(
          `There is no docs page "${canonical}".${close.length ? ` Pages with similar names:\n${close.map((e) => `- ${e.path}: ${e.title}`).join('\n')}` : ' Call search_docs to find the right page.'}`,
          true,
        );
      }
      const markdown = page.markdown;
      const source = docs.sourceLine();
      const footer = `Page: ${docsUrl(page.path)}\n${source}`;
      let body = markdown;
      let sectionName: string | undefined;
      if (section) {
        const found = findSection(markdown, parseSectionPath(section));
        if (!found) {
          return text(`The page ${page.path} has no section "${quote(section)}". Its sections:\n\n${limitOutline(outline(markdown, 4))}\n\n${footer}`, true);
        }
        body = found.text;
        sectionName = parseSectionPath(section).join(' > ');
      }

      // The exact text, one part at a time.
      if (full || offset !== undefined) {
        const clean = cleanForAssistant(body).trim();
        const part = textPart(clean, offset ?? 0, READ_PART_CHARS);
        const where = `read_doc path "${page.path}"${sectionName ? `, section "${sectionName}"` : ''}, full: true`;
        const range = `characters ${part.start.toLocaleString('en-US')} to ${part.end.toLocaleString('en-US')} of ${part.total.toLocaleString('en-US')}`;
        const next =
          part.end < part.total
            ? `More follows. This part is ${range}. Read the next part with ${where}, offset: ${part.end}.${part.cutInsideCode ? ' This part ends inside a long code block, which continues in the next part.' : ''}`
            : part.start > 0
              ? `This is the last part (${range}).`
              : `This is the whole ${sectionName ? 'section' : 'page'} (${part.total.toLocaleString('en-US')} characters).`;
        return text(`${part.text}\n\n> ${next}\n\n${footer}`);
      }

      if (section) {
        return text(`${compact(body, { budget: READ_SHORT_CHARS, pagePath: page.path }).text}\n\n${footer}`);
      }
      if (markdown.length > READ_SHORT_CHARS) {
        return text(
          `${introOf(markdown)}\n\nThis page is ${markdown.length.toLocaleString('en-US')} characters, too long to return whole. Ask for one section with the section argument, or read the exact text in parts with full: true. Sections, with their sizes:\n\n${limitOutline(outline(markdown, 3))}\n\n${footer}`,
        );
      }
      return text(`${compact(markdown, { budget: READ_SHORT_CHARS, pagePath: page.path }).text}\n\n${footer}`);
    }),
  );

  server.registerTool(
    'get_types',
    {
      title: 'Look up TypeScript types',
      description:
        'Look up a published SDK type or function and its import path. Pass an exact name such as VideoEditorProps or EditorAIConfig.',
      inputSchema: z.object({
        name: z.string().min(1).max(MAX_TEXT).describe('The exact name, for example "VideoEditorProps".'),
        package: z.enum(TYPE_PACKAGES).optional().describe('The package to look in. Default: media-editor, which has the types of both editors.'),
      }),
      annotations: { ...ANNOTATIONS, openWorldHint: false },
    },
    guarded('get_types', async ({ name, package: pkgName }) => {
      const short = (pkgName ?? 'media-editor') as TypePackage;
      const pkg = types.package(short);
      const key = name.trim();
      const { declarations, related, suggestions } = types.lookup(short, key);
      if (declarations.length === 0) {
        return text(
          `${pkg.name}@${pkg.version} has no declaration named "${quote(name)}".${suggestions.length ? `\nSimilar names: ${suggestions.join(', ')}` : ''}`,
          true,
        );
      }
      const entryPoints = [];
      if (types.entryExports(short, '').has(key)) entryPoints.push(`"${pkg.name}"`);
      if (types.entryExports(short, 'react').has(key)) entryPoints.push(`"${pkg.name}/react"`);
      const lines = [`# ${key} in ${pkg.name}@${pkg.version}`, ''];
      lines.push(
        entryPoints.length
          ? `Exported: yes. Import it from ${entryPoints.join(' or ')}.`
          : 'Exported: no. It is used inside other public types, but you cannot import it by this name.',
        '',
      );
      // A short alias such as "type VideoEditorProps = A & B & C" shows no props by
      // itself, so the declarations it is made of are added, one level deep.
      const shown = [...declarations];
      const isShortAlias = declarations.length === 1 && /\btype\s/.test(declarations[0].text) && declarations[0].text.replace(/\/\*\*[\s\S]*?\*\//g, '').length < 400;
      if (isShortAlias) {
        for (const part of related) {
          const found = types.lookup(short, part).declarations;
          if (found.length === 1) shown.push(found[0]);
        }
      }
      let body = shown.map((d) => `\`\`\`ts\n// ${d.file}\n${d.text}\n\`\`\``).join('\n\n');
      if (body.length > 24000) body = `${body.slice(0, 24000)}\n\`\`\`\n\n(Cut at 24,000 characters.)`;
      lines.push(body, '');
      if (related.length) lines.push(`Types used here that get_types can show: ${related.join(', ')}`);
      lines.push(`Types from the published package on npm, read when this server was deployed (${types.generatedAt().slice(0, 10)}).`);
      return text(lines.join('\n'));
    }),
  );

  // ---------------------------------------------------------------------------
  // Prompts. Claude Code shows them as slash commands: /mcp__layermetry__add-editor.
  // ---------------------------------------------------------------------------

  // SDK v2 rule: .optional() goes on the completable schema, not inside it. With the
  // optional inside, completion lists come back empty without an error.
  const frameworkArg = completable(
    z.string().max(MAX_TEXT).describe(`One of: ${FRAMEWORKS.join(', ')}. Leave empty to detect it from the project.`),
    (value) => FRAMEWORKS.filter((f) => f.startsWith(value ?? '')),
  ).optional();
  const editorArg = completable(
    z.string().max(MAX_TEXT).describe('image, video or both. Leave empty to ask.'),
    (value) => EDITORS.filter((e) => e.startsWith(value ?? '')),
  ).optional();

  server.registerPrompt(
    'add-editor',
    {
      title: 'Add the Layermetry editor to this app',
      description: 'Adds the Layermetry image or video editor to the current project, with the exact steps for its framework.',
      argsSchema: z.object({ framework: frameworkArg, editor: editorArg }),
    },
    ({ framework, editor }) => {
      const fw = framework?.trim().toLowerCase();
      const ed = editor?.trim().toLowerCase();
      const lines = ['Add the Layermetry editor to this project.', ''];
      if (fw && (FRAMEWORKS as readonly string[]).includes(fw)) lines.push(`Framework: ${fw}.`);
      else lines.push('Framework: find it from the project files (package.json, Gemfile, composer.json, *.csproj), as the Layermetry server instructions describe.');
      if (ed && (EDITORS as readonly string[]).includes(ed)) lines.push(`Editor: ${ed}.`);
      else lines.push('Editor: ask the developer whether they want the image editor, the video editor, or both, unless they already said.');
      lines.push(
        '',
        'Steps:',
        '1. Call the layermetry tool get_setup_guide with the framework and the editor.',
        '2. Install the package it names, and add the mount code to the project, adapted to the existing app structure. Always pass onExport: the types mark it optional, but without it the export panel has no Save & Exit, and the file never reaches the app. Do not invent props: check with get_types when unsure.',
        '3. Use the licence-key environment variable the guide names. Do not read an existing .env file and do not invent a key.',
        '4. Give the editor container a real height.',
        '5. Run the build, start the dev server, and check that the editor is on the page.',
        '6. Tell the developer what you changed. If the guide has a last step about the licence key, end your message with the question it gives. Otherwise say which file to put the key in.',
      );
      return { messages: [{ role: 'user', content: { type: 'text', text: lines.join('\n') } }] };
    },
  );

  const featureArg = completable(
    z.string().max(MAX_TEXT).describe(`One of: ${FEATURES.join(', ')}.`),
    (value) => FEATURES.filter((f) => f.startsWith(value ?? '')),
  );

  // get_feature_guide answers for one editor at a time, so this prompt offers only
  // "image" and "video" (review S3). An app with both editors gets one call per editor.
  const featureEditorArg = completable(
    z.string().max(MAX_TEXT).describe('image or video. Leave empty when the app has both editors, or to find out from the project.'),
    (value) => DOCS_EDITORS.filter((e) => e.startsWith(value ?? '')),
  ).optional();

  server.registerPrompt(
    'add-feature',
    {
      title: 'Add a Layermetry editor feature',
      description: 'Adds one feature (for example theming, custom-actions or ai-endpoint) to an app that already has the Layermetry editor.',
      argsSchema: z.object({ feature: featureArg, editor: featureEditorArg }),
    },
    ({ feature, editor }) => {
      // Only known values reach the text, so a prompt argument cannot add instructions.
      const known = (FEATURES as readonly string[]).includes(feature.trim()) ? feature.trim() : null;
      const ed = editor && (DOCS_EDITORS as readonly string[]).includes(editor.trim().toLowerCase()) ? editor.trim().toLowerCase() : null;
      const first = known
        ? `Add the Layermetry editor feature "${known}" to this project${ed ? ` (the ${ed} editor)` : ''}.`
        : `Ask the developer which Layermetry editor feature to add. The features are: ${FEATURES.join(', ')}.`;
      const editorStep = ed
        ? `2. Call the layermetry tool get_feature_guide with the feature, editor "${ed}", the framework and the package.`
        : '2. Call the layermetry tool get_feature_guide with the feature, the editor, the framework and the package. Its editor must be "image" or "video". If the project has both editors, call it twice: once with editor "image" and once with editor "video", each time with package "@layermetry/media-editor".';
      return {
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              first,
              '',
              '1. Find where the project mounts the Layermetry editor, its framework, and which editor package it uses.',
              editorStep,
              '3. Change the existing mount code; do not add a second editor. Check every new prop with get_types.',
              '4. AI vendor keys stay on the server. Never put them in browser code.',
              '5. Run the build and check the page.',
            ].join('\n'),
          },
        },
      ],
      };
    },
  );

  registerWorkflowPrompts(server);
  registerOverviewPrompt(server);
  return server;
}
