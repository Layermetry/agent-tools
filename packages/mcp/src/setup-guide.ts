// Builds the answer of get_setup_guide: everything needed to add one editor to one
// stack, in the order the work is done, and nothing else.
//
// Examples come from the framework docs. The Angular example adapts the documented
// custom element to lazy loading for either editor or both in one component.

import {
  DEFAULT_PACKAGE,
  DOCS_EXAMPLE_PACKAGE,
  FRAMEWORK_INFO,
  LAUNCH_CSP,
  LICENSE_FACTS,
  docsUrl,
  frameworkDocsPath,
  frameworkDocsUrl,
  startersFor,
  VITE_FRAMEWORKS,
  editorPackage,
  type DocsEditor,
  type EditorChoice,
  type EditorPackage,
  type Framework,
  type PackageName,
} from './catalog.js';
import { angularUsage } from './angular-setup.js';
import { stickerCollection } from './sticker-collection.js';
import type { DocsStore, PageResult } from './docs-store.js';
import { codeBlocks, compact, findSection, introOf, parseHeadings, rewritePackage } from './markdown.js';

/**
 * Second-level sections of a framework page that are not about setting the editor up.
 * They hold the feature docs (served by get_feature_guide instead) and the links list.
 * Angular and Svelte appear as sections of the JavaScript page. Each has its own setup option.
 */
const NOT_SETUP = new Set(
  [
    'Configuration',
    'Content',
    'Styling and export',
    'AI assistant',
    'Programmatic editing',
    'Media utilities',
    'Additional resources',
    'Angular',
    'Svelte',
  ].map((s) => s.toLowerCase()),
);

/**
 * Paragraphs that tell a person how to try the examples on the docs page itself
 * ("for each complete App.tsx on this page..."). They mean nothing outside that page,
 * so they are removed from the guide.
 */
const DOCS_PAGE_ONLY = [
  /one complete example at a time/i,
  /excerpts? (blocks )?show only/i,
  /\*\*Prop excerpt\*\* blocks/i,
  /not bundled with this page/i,
  /does not create (handlers|those routes)/i,
  /need(s)? matching App Router route handlers/i,
  /examples that call your backend/i,
  /Relative backend routes need/i,
  /Each example states its expected result/i,
];

function dropDocsPageParagraphs(markdown: string): string {
  const paragraphs = markdown.split(/\n{2,}/);
  let inFence = false;
  const kept: string[] = [];
  for (const paragraph of paragraphs) {
    // A paragraph inside a code block (a blank line in code) must never be dropped.
    const fences = (paragraph.match(/^\s*(```|~~~)/gm) ?? []).length;
    const wasInFence = inFence;
    if (fences % 2 === 1) inFence = !inFence;
    if (!wasInFence && fences === 0 && DOCS_PAGE_ONLY.some((re) => re.test(paragraph))) continue;
    kept.push(paragraph);
  }
  return kept.join('\n\n');
}

/**
 * The rule that goes directly above the first mount example. The types mark onExport
 * as optional, so an assistant that trusts the types leaves it out; the docs
 * (video/support/troubleshooting, "Save & Exit is missing") say what that costs.
 */
export const ON_EXPORT_RULE =
  'Always pass `onExport`. The types mark it optional, but without it the export panel has no Save & Exit, and the file never reaches your app.';

/** Puts a paragraph directly above the first code block of a piece of Markdown. */
function beforeFirstFence(markdown: string, paragraph: string): string {
  const lines = markdown.split('\n');
  const index = lines.findIndex((line) => /^\s*(```|~~~)/.test(line));
  if (index < 0) return `${markdown}\n\n${paragraph}`;
  return [...lines.slice(0, index), paragraph, '', ...lines.slice(index)].join('\n');
}

/** Size budgets, in characters, that keep the whole guide to a few KB per part. */
const BUDGET = {
  usage: 6000,
  secondUsage: 3500,
  stackSection: 4000,
  launch: 3000,
  export: 2500,
  troubleshooting: 2500,
};

interface StackPage {
  editor: DocsEditor;
  path: string;
  result: PageResult;
  /** The docs text with the selected package in its examples. */
  markdown: string;
}

async function loadStackPage(store: DocsStore, editor: DocsEditor, framework: Framework, packageName: string): Promise<StackPage> {
  const path = frameworkDocsPath(editor, framework);
  const result = await store.getPage(path);
  if (!result) throw new Error(`The docs page ${path} is missing from the docs site.`);
  const markdown = rewritePackage(result.markdown, DOCS_EXAMPLE_PACKAGE, packageName);
  return { editor, path, result, markdown };
}

function topSections(markdown: string): string[] {
  return parseHeadings(markdown)
    .headings.filter((h) => h.depth === 2)
    .map((h) => h.text);
}

/** core: true means the section is setup code that must arrive whole (see compact's allowCut). */
function section(page: StackPage, path: string[], budget: number, core = false): string | null {
  const found = findSection(page.markdown, path);
  if (!found) return null;
  return compact(dropDocsPageParagraphs(found.text), { budget, pagePath: page.path, allowCut: !core }).text;
}

/** Moves every heading down so a docs "## Usage" sits under our own "## 4." heading. */
function demote(markdown: string, levels: number): string {
  let inFence = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return line.replace(/^(#{1,6})\s/, (_, hashes: string) => `${'#'.repeat(Math.min(6, hashes.length + levels))} `);
    })
    .join('\n');
}

/** The paragraphs at the start of a section, before its first example box, code or subsection. */
function leadParagraphs(sectionText: string): string {
  const lines = sectionText.split('\n').slice(1);
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*(<Accordion|#|```|~~~)/.test(line)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

/** The short AI prop example the docs give for this stack, inside "Custom AI endpoint". */
function aiExcerpt(page: StackPage): { info: string; code: string } | null {
  const found = findSection(page.markdown, ['Configuration', 'Custom AI endpoint']);
  if (!found) return null;
  const blocks = codeBlocks(found.text);
  return (
    blocks.find((b) => /prop excerpt/i.test(b.info) && b.code.includes('endpointUrl')) ??
    blocks.find((b) => b.code.includes('endpointUrl') && b.code.length < 1500) ??
    null
  );
}

function fenceLanguage(info: string): string {
  return info.split(/\s+/)[0] || 'text';
}

function knownMistakes(framework: Framework, pkg: EditorPackage): string[] {
  const tag = pkg.tags.map((t) => `<${t}>`).join(' or ');
  const mistakes: string[] = [
    'A container with no height. The editor fills its box, so a box of 0 px shows nothing, and the console stays empty. Give the box a real height, for example `position: fixed; inset: 0` or `height: 80vh`. (Docs: Troubleshooting, "Blank editor".)',
    `Installing more than one of @layermetry/media-editor, @layermetry/image-editor and @layermetry/video-editor in one app. They register the same tag names, so two on one page conflict. Check package.json before you install. This guide uses ${pkg.name}. (Package README.)`,
    'No licence key, or a development key on a host that is not local. The editor then shows "License Validation Failed" with one sentence that gives the reason. (Docs: License keys.)',
    "Using the old AI option names proxyUrl or aiProxyUrl. The editor no longer reads them, so AI stays switched off. Use ai={{ endpointUrl: '/api/ai' }}. (Docs: Options, AI.)",
    'Putting an AI vendor key in browser code, or in a VITE_ or NEXT_PUBLIC_ variable. Those are copied into the page. The key belongs on your server, behind your AI endpoint.',
    'Importing a stylesheet from the package, such as dist/index.css or dist/embed.css. The package has no CSS file: it adds its own styles when the editor mounts. The import fails the build. (Next.js example app README.)',
    'Exporting on a deployed site served over plain http://. Export needs HTTPS outside localhost. (Docs: Troubleshooting.)',
    'Leaving out onExport. Without it, the editor has no "Save & Exit"; its Export button downloads the file instead. (Docs: Troubleshooting.)',
    `A Content Security Policy that blocks the editor. Start with \`${LAUNCH_CSP}\` and add your own service origins. (Docs: Launch checklist.)`,
  ];
  if (FRAMEWORK_INFO[framework].route === 'react-component') {
    mistakes.push(
      'Tailwind CSS v4 with its utilities in a cascade layer. The editor adds its CSS reset without a layer, and that beats everything in @layer utilities, so borders and backgrounds of your own page disappear. Import Tailwind\'s utilities.css without a layer. (Next.js example app README.)',
    );
  }
  switch (framework) {
    case 'nextjs':
      mistakes.unshift(
        'Importing the editor normally in Next.js. It touches window when it loads, so server rendering fails. Load it with next/dynamic and { ssr: false } in a file that starts with \'use client\'. (Docs: Client-side rendering.)',
      );
      break;
    case 'vue':
      mistakes.unshift(
        `Forgetting compilerOptions.isCustomElement in vite.config.ts. Vue then tries to resolve ${tag} as a Vue component. Also pass the options with :props.prop; a plain attribute carries text only, so functions such as onExport are lost. (Docs: Vue.)`,
      );
      break;
    case 'javascript':
      mistakes.unshift(
        'Loading the package with a classic script. The browser says "Unexpected token \'export\'". Use <script type="module">. (Docs: Troubleshooting.)',
        'Importing the package by its bare name on a page without a build tool. The browser says "Failed to resolve module specifier". Import the file by its path instead. (Docs: Troubleshooting.)',
      );
      break;
    case 'electron':
      mistakes.unshift(
        'Loading the page from file:// or app://. Those have no host name, so the licence check fails. Serve it from http://localhost. (Docs: Electron, Local server origin.)',
      );
      break;
    case 'rails':
    case 'laravel':
    case 'blazor':
      mistakes.unshift(
        'The editor disappears after a page change, because the framework replaced the part of the page that holds it. Mount and release it the way this guide shows. (Docs: Troubleshooting.)',
      );
      break;
    default:
      break;
  }
  return mistakes;
}

/** The environment variable that holds the key, or undefined where the stack has none. */
function licenseEnvName(framework: Framework, editor: EditorChoice): string | undefined {
  if (framework === 'nextjs') return 'NEXT_PUBLIC_LAYERMETRY_LICENSE_KEY';
  const starter = startersFor(framework, editor)[0];
  if (starter?.envName === 'VITE_LAYERMETRY_LICENSE_KEY' || ['react-19', 'react-18', 'vue', 'svelte'].includes(framework)) {
    return 'VITE_LAYERMETRY_LICENSE_KEY';
  }
  return undefined;
}

function licenseStep(framework: Framework, editor: EditorChoice): string {
  const lines = [...LICENSE_FACTS.map((f) => `- ${f}`)];
  const envName = licenseEnvName(framework, editor);
  if (framework === 'nextjs') {
    lines.push(
      `- In Next.js, the starters read the key from \`${envName}\` with \`process.env.${envName}\`. The NEXT_PUBLIC_ prefix makes Next.js copy the value into the browser code, which is fine for this key.`,
    );
  } else if (envName) {
    lines.push(`- In a Vite app, the starters read the key from \`${envName}\` with \`import.meta.env.${envName}\`.`);
  }
  lines.push(
    '- Assistant: do not read an existing .env file, do not make up a key, and do not ask for the key in the chat. Without a key the editor shows "License Validation Failed", which still proves that it mounted.',
    envName
      ? '- Assistant: step 11 says how to finish. Your last message must ask the developer about `.env.local`.'
      : '- Assistant: tell the developer exactly which file and line to put the key in.',
  );
  return lines.join('\n');
}

/**
 * How the assistant ends its work. It is the last step because an instruction in the middle of the
 * guide was read and then forgotten: Codex told the developer to add the key to a file that did not
 * exist (11 December 2026).
 */
function finishStep(framework: Framework, editor: EditorChoice): string | null {
  const envName = licenseEnvName(framework, editor);
  if (!envName) return null;
  const ignoreRule = framework === 'nextjs' ? '`.env*` in a new Next.js app' : '`*.local` in a new Vite app';
  return [
    'Check whether the file `.env.local` exists in the app\'s own folder (the one with package.json). Do not open it.',
    '',
    'If it does not exist, the LAST line of your final message must be this question. Do not replace it with instructions:',
    '',
    '> Shall I create `.env.local`, so you can paste your licence key into it?',
    '',
    `If the developer says yes: create the file, holding only the line \`${envName}=\`. Check that .gitignore covers it (${ignoreRule}), so the key is not committed. Try to open the file for them. Then tell them its full path, where to get the key, to paste the key directly after the equals sign and save, and to restart the dev server if the page does not change.`,
    '',
    `If \`.env.local\` already exists: do not read it or replace it. Give the developer the line \`${envName}=\` to add, and where to get the key.`,
  ].join('\n');
}

function starterStep(framework: Framework, editor: EditorChoice): string {
  const starters = startersFor(framework, editor);
  if (starters.length === 0) {
    return `There is no starter app for ${FRAMEWORK_INFO[framework].label} with the ${editor === 'both' ? 'image and video' : editor} editor. Add the editor to the existing app with the steps below.`;
  }
  const lines = starters.map(
    (s) =>
      `- \`npx ${s.name} ${s.defaultFolder}\` creates a new ${s.editor} editor app in the folder ${s.defaultFolder}. Then \`cd ${s.defaultFolder} && npm install && npm run dev\`, and open ${s.devUrl}. It reads the key from \`${s.envName}\` in .env. It installs @layermetry/media-editor.`,
  );
  lines.push(
    '',
    'A starter creates a NEW app in an empty folder. Use it only when the developer wants a new app. To add the editor to an existing app, follow the steps below.',
    '',
    'If you used the starter, skip step 1 and keep @layermetry/media-editor. The starter already depends on it, and installing a second editor package would conflict with it.',
  );
  return lines.join('\n');
}

export interface SetupGuide {
  text: string;
  /** The docs pages the answer was built from. */
  sources: string[];
  /** True when the package cannot hold the chosen editor, and the text says why. */
  refused?: boolean;
}

/** The "which package" paragraph of step 1, the same for every stack. */
function packageChoice(editor: EditorChoice, pkg: EditorPackage, chosen: boolean): string {
  const lines = [
    'Which package:',
    `- ${DEFAULT_PACKAGE}: both editors in one package. This is the default, and the package that the docs, the quickstarts and the starter apps use.`,
    '- @layermetry/video-editor or @layermetry/image-editor: one editor only, a smaller download. Choose one of these only when the app will never need the other editor. Then call get_setup_guide again with `package` set to it.',
    '- First read package.json. If it already lists one of these three packages, keep that package and pass it as `package`. Never install a second one: they register the same tag names, so two in one app conflict.',
    '',
    `${chosen ? 'This guide uses the package you chose' : 'This guide uses the default'}: ${pkg.name}${pkg.name === DEFAULT_PACKAGE && editor !== 'both' ? `, with only the ${editor} editor mounted` : ''}.`,
  ];
  return lines.join('\n');
}

/** Loading the editor only when it opens, so the first page of the app stays small. */
function loadOnOpen(framework: Framework, pkg: EditorPackage): string | null {
  const info = FRAMEWORK_INFO[framework];
  // Next.js already loads the editor with next/dynamic, and the Angular guide already
  // imports the package when the editor opens.
  if (framework === 'nextjs' || framework === 'angular') return null;
  const why =
    'The editor is about 2 MB of JavaScript, compressed. Imported normally, it is part of the first download of the page. Loaded as below, it downloads only when the user opens the editor, so the rest of the app starts fast (in a new Vite React app, the first download went from about 2,140 kB to 70 kB, compressed). Vite still prints "Some chunks are larger than 500 kB" for the editor\'s own file. That is expected.';
  if (info.route === 'react-component') {
    const component = pkg.components[0];
    return [
      '### Load the editor only when it opens', '', why, '',
      '```tsx',
      "import { lazy, Suspense } from 'react';",
      '',
      `const ${component} = lazy(() =>`,
      `  import('${pkg.reactImport}').then((mod) => ({ default: mod.${component} })),`,
      ');',
      '',
      '// Render it only while the editor is open:',
      '// <Suspense fallback={null}>{open && <' + component + ' licenseKey={licenseKey} onExport={handleExport} onClose={() => setOpen(false)} />}</Suspense>',
      '```',
    ].join('\n');
  }
  const mount = pkg.mountFunctions[0];
  return [
    '### Load the editor only when it opens', '', why, '',
    '```js',
    'async function openEditor(container) {',
    `  const { ${mount} } = await import('${pkg.name}');`,
    `  return ${mount}(container, { licenseKey, onExport: handleExport });`,
    '}',
    '```',
  ].join('\n');
}

export async function buildSetupGuide(
  store: DocsStore,
  framework: Framework,
  editor: EditorChoice,
  packageName?: PackageName,
): Promise<SetupGuide> {
  const info = FRAMEWORK_INFO[framework];
  const resolved = editorPackage(editor, packageName ?? DEFAULT_PACKAGE);
  if (!resolved) {
    const holds = packageName === '@layermetry/video-editor' ? 'the video editor' : 'the image editor';
    return {
      text: `${packageName} holds only ${holds}, so it cannot give the ${editor === 'both' ? 'image and video editors' : `${editor} editor`}. Call get_setup_guide again with package "${DEFAULT_PACKAGE}" (both editors), or with the package for that editor alone.`,
      sources: [],
      refused: true,
    };
  }
  const pkg = resolved;
  const editors: DocsEditor[] = editor === 'both' ? ['video', 'image'] : [editor];
  const pages = await Promise.all(editors.map((e) => loadStackPage(store, e, framework, pkg.name)));
  const main = pages[0];
  const angular = framework === 'angular';
  const editorName = editor === 'both' ? 'image and video editors' : `${editor} editor`;

  const out: string[] = [];
  out.push(`# Add the Layermetry ${editorName} to a ${info.label} app`);
  out.push('');
  const intro = introOf(main.markdown)
    .split('\n')
    .filter((line) => !/^#\s/.test(line) && !/^>\s/.test(line) && !/^Source:/.test(line))
    .join('\n')
    .trim();
  if (intro && !angular) out.push(intro, '');
  out.push(
    `Route for this stack: ${info.route === 'react-component' ? `the React component (${pkg.components.join(', ')} from ${pkg.reactImport})` : `the custom element (${pkg.tags.map((t) => `<${t}>`).join(', ')}) or the mount function (${pkg.mountFunctions.join(', ')})`}.`,
  );
  for (const note of info.notes) out.push(`- ${note}`);
  out.push('');

  // 1. Package
  out.push('## 1. Install the package', '');
  out.push(packageChoice(editor, pkg, packageName !== undefined), '');
  if (pkg.name !== DOCS_EXAMPLE_PACKAGE) {
    out.push(
      `The docs pages write their examples with the universal package ${DOCS_EXAMPLE_PACKAGE}, which has the same API. The code below uses ${pkg.name}.`,
      '',
    );
  }
  // The docs' own Installation section has the install command, and for some stacks
  // a build setting as well (Vue's custom-element rule, for example). Its heading is
  // dropped because this step already has one.
  const installation = section(main, ['Installation'], BUDGET.stackSection, true);
  if (installation) out.push(installation.split('\n').slice(1).join('\n').trim(), '');
  else out.push('```bash', `npm install ${pkg.name}`, '```', '');
  const requirements = section(main, ['Requirements'], BUDGET.stackSection);
  if (requirements) out.push(demote(requirements, 1), '');
  if (VITE_FRAMEWORKS.includes(framework)) {
    out.push(
      'Node.js: current Vite versions (7 and later) need Node.js 20.19 or later, or 22.12 or later. On an older Node.js, `npm run build` can stop with "Cannot find native binding". Check with `node --version` before you build.',
      '',
    );
  }

  // 2. Starter
  out.push('## 2. Starter app (only for a new app)', '', starterStep(framework, editor), '');

  // 3. Licence
  out.push('## 3. Licence key', '', licenseStep(framework, editor), '');

  // 4. Mount
  out.push('## 4. Mount the editor', '');
  if (angular) {
    out.push(beforeFirstFence(angularUsage(pkg), ON_EXPORT_RULE), '');
  } else {
    let ruleAdded = false;
    for (const page of pages) {
      if (pages.length > 1) out.push(`### The ${page.editor} editor`, '');
      const usage = section(page, ['Usage'], page === main ? BUDGET.usage : BUDGET.secondUsage, true);
      if (!usage) continue;
      let text = demote(usage, page === main && pages.length === 1 ? 1 : 2);
      if (!ruleAdded) {
        text = beforeFirstFence(text, ON_EXPORT_RULE);
        ruleAdded = true;
      }
      out.push(text, '');
    }
    if (!ruleAdded) out.push(ON_EXPORT_RULE, '');
  }
  const handled = new Set(['installation', 'requirements', 'usage', 'launch from a button', 'handling the export', 'troubleshooting']);
  for (const name of angular ? [] : topSections(main.markdown)) {
    const key = name.toLowerCase();
    if (handled.has(key) || NOT_SETUP.has(key)) continue;
    const text = section(main, [name], BUDGET.stackSection, true);
    if (text) out.push(demote(text, 1), '');
  }

  out.push(stickerCollection(framework, pkg), '');

  // 5. Size
  out.push('## 5. Give the container a real size', '');
  const layout = findSection(main.markdown, ['Configuration', 'Layout and sizing']);
  if (layout) {
    const lead = leadParagraphs(layout.text);
    if (lead) out.push(lead, '');
  }
  const sizing = findSection(main.markdown, ['Configuration', 'Layout and sizing', 'Container sizing']);
  if (sizing) out.push(sizing.text.split('\n').slice(1).join('\n').trim(), '');
  out.push(
    'Check: in the browser, the element that holds the editor must have a height above 0 px. A box of 0 px shows a blank editor with no error.',
    '',
  );

  // 6. Open, close and clean up
  out.push('## 6. Open, close and clean up', '');
  const launch = angular ? null : section(main, ['Launch from a button'], BUDGET.launch, true);
  if (launch) out.push(demote(launch, 1), '');
  if (info.route === 'react-component') {
    out.push(
      'The React component starts the editor when it mounts and unmounts it when React removes it. Remove the component (or render nothing) in onClose.',
      '',
    );
  } else {
    out.push(
      'The mount function returns a handle: call `handle.unmount()` when the page or view goes away. A custom element releases the editor when it is removed from the page.',
      '',
    );
  }
  const lazyPart = loadOnOpen(framework, pkg);
  if (lazyPart) out.push(lazyPart, '');

  // 7. Export
  const exportText = section(main, ['Handling the export'], BUDGET.export);
  if (exportText) out.push('## 7. Receive the exported file', '', demote(exportText, 1), '');

  // 8. AI
  out.push('## 8. Optional: AI features through your own server', '');
  out.push(
    "The AI features stay off until you connect them. Pass `ai` with `endpointUrl`, the address of a route on your own server. That route holds the AI vendor key and calls the vendor. A relative address such as '/api/ai' is on the same origin and needs no CORS. Each feature can be switched on or off, for example ai={{ endpointUrl: '/api/ai', image: true }}.",
    '',
  );
  const excerpt = aiExcerpt(main);
  if (angular) {
    out.push('Add this property inside the Angular component’s `editorProps` object:', '',
      '```ts', "ai: { endpointUrl: '/api/ai', image: true },", '```', '');
  } else if (excerpt) {
    // The docs examples point at a local test server; say so only when this one does.
    const port = excerpt.code.includes('8787') ? ' (it points at a local test server on port 8787)' : '';
    out.push(`The docs example for ${info.label}${port}:`, '');
    out.push(`\`\`\`${fenceLanguage(excerpt.info)}`, excerpt.code, '```', '');
  }
  out.push(
    '- Keep vendor keys on the server. Never put them in browser code, or in VITE_ or NEXT_PUBLIC_ variables.',
    '- The old names proxyUrl and aiProxyUrl switch AI off. Use ai.endpointUrl.',
    '- Use exactly one transport: endpointUrl or requestFn.',
    `- The request and response format, and a complete example server: call get_feature_guide with feature "ai-endpoint", editor "${main.editor}", framework "${framework}".`,
    '',
  );

  // 9. Mistakes
  out.push('## 9. Known mistakes', '');
  for (const mistake of knownMistakes(framework, pkg)) out.push(`- ${mistake}`);
  out.push('');
  const trouble = section(main, ['Troubleshooting'], BUDGET.troubleshooting);
  if (trouble) out.push(demote(trouble, 1), '');

  // 10. Check
  out.push('## 10. Check that it works', '');
  out.push(
    '1. Run the production build (for example `npm run build`) and fix every error.',
    '2. Start the dev server and open the page that holds the editor.',
    `3. Confirm the editor is on the page. ${info.route === 'custom-element' ? `The element ${pkg.tags.map((t) => `<${t}>`).join(' or ')} is in the DOM.` : `The React component renders a <div> and the editor draws inside it.`} Its container is taller than 0 px.`,
    '4. Without a valid key you see "License Validation Failed". That is expected until the key is set, and it proves the editor mounted. A blank area with no message means the container has no height.',
    '5. With a valid key, open the Export panel and confirm it offers "Save & Exit". If it offers only "Export", onExport is missing, and exported files never reach your app.',
    '',
  );

  // Links
  out.push('## Docs', '');
  for (const page of pages) out.push(`- ${FRAMEWORK_INFO[framework].label}, ${page.editor} editor: ${frameworkDocsUrl(page.editor, framework)}`);
  out.push(`- Licence keys: ${docsUrl(`${main.editor}/license-keys`)}`);
  out.push(`- All options: ${docsUrl(`${main.editor}/reference/options`)}`);
  out.push(`- Troubleshooting: ${docsUrl(`${main.editor}/support/troubleshooting`)}`);
  out.push(
    `- For one option or feature: get_feature_guide. For a prop's exact type: get_types (for example "${editor === 'image' ? 'ImageEditorProps' : 'VideoEditorProps'}").`,
  );
  out.push('');

  // 11. Finish. Last in the guide on purpose: see finishStep.
  const finish = finishStep(framework, editor);
  if (finish) out.push('## 11. Finish: ask about the licence key', '', finish);

  return {
    text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    sources: pages.map((p) => p.path),
  };
}
