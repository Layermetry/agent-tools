// Builds the answer of get_feature_guide.
//
// With a framework, the code comes from that framework's page, so a Vue developer
// gets Vue code. Without one, it comes from the standalone feature page, which is
// written for React. Either way the answer is shortened to a few KB, with hints that
// say how to read anything that was left out.

import {
  DEFAULT_PACKAGE,
  DOCS_EXAMPLE_PACKAGE,
  FEATURE_INFO,
  FRAMEWORK_INFO,
  docsUrl,
  frameworkDocsPath,
  frameworkDocsUrl,
  type DocsEditor,
  type Feature,
  type Framework,
} from './catalog.js';
import type { DocsStore } from './docs-store.js';
import { compact, findSection, rewritePackage } from './markdown.js';
import type { TypesStore } from './types-store.js';

const BUDGET_TOTAL = 14000;

export interface FeatureGuide {
  text: string;
  /** The docs pages the answer was built from. */
  sources: string[];
  refused?: boolean;
}

interface GuidePart {
  path: string;
  markdown: string;
}

function demoteTo(markdown: string, top: number): string {
  // Puts the section's own heading at level "top", and its subsections below it.
  const first = /^(#{1,6})\s/m.exec(markdown);
  const shift = first ? top - first[1].length : 0;
  if (shift === 0) return markdown;
  let inFence = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return line.replace(/^(#{1,6})\s/, (_, h: string) => `${'#'.repeat(Math.max(1, Math.min(6, h.length + shift)))} `);
    })
    .join('\n');
}

function takeSections(parts: GuidePart[], headings: string[][]): GuidePart[] {
  const selected: GuidePart[] = [];
  for (const heading of headings) {
    for (const part of parts) {
      const found = findSection(part.markdown, heading);
      if (!found) continue;
      const lines = part.markdown.split('\n');
      lines.splice(found.heading.line, found.heading.end - found.heading.line);
      part.markdown = lines.join('\n').trim();
      selected.push({ path: part.path, markdown: found.text });
      break;
    }
  }
  return selected;
}

function shortenParts(parts: GuidePart[], budget: number): string[] {
  const available = parts.filter(({ markdown }) => markdown);
  const perPart = Math.floor(budget / Math.max(1, available.length));
  return available.map(({ path, markdown }) => demoteTo(compact(markdown, { budget: perPart, pagePath: path }).text, 2));
}

export async function buildFeatureGuide(
  store: DocsStore,
  types: TypesStore,
  feature: Feature,
  editor: DocsEditor,
  framework?: Framework,
  /** The editor package the app uses. Defaults to the universal package, as get_setup_guide does. */
  packageName?: string,
): Promise<FeatureGuide> {
  const info = FEATURE_INFO[feature];
  if (!info.editors.includes(editor)) {
    const other = info.editors.join(' and ');
    return {
      text: `${info.title} is available for the ${other} editor only, not for the ${editor} editor. Call get_feature_guide again with editor "${info.editors[0]}" if that is what the developer needs.`,
      sources: [],
      refused: true,
    };
  }
  const pkg = { name: packageName ?? DEFAULT_PACKAGE };
  const sources: FeatureGuide['sources'] = [];
  const out: string[] = [`# ${info.title}: ${editor} editor${framework ? `, ${FRAMEWORK_INFO[framework].label}` : ''}`, '', info.summary, ''];

  if (info.facts?.length) {
    out.push('## Key facts', '');
    for (const fact of info.facts) out.push(`- ${fact}`);
    out.push('');
  }

  const excerpts: GuidePart[] = [];
  const links: string[] = [];
  // Without a framework, or when the framework page has no such section, the
  // standalone pages answer. Their examples use React.
  let usedFrameworkPage = false;
  // A feature with no standalone page (item locking, for example) is documented only
  // on the framework pages, so without a framework the React 19 page answers.
  const pageFramework: Framework | undefined = framework ?? (info.pages.length === 0 && info.frameworkSections.length > 0 ? 'react-19' : undefined);
  if (pageFramework && info.frameworkSections.length > 0) {
    const path = frameworkDocsPath(editor, pageFramework);
    const page = await store.getPage(path);
    if (page) {
      sources.push(page.path);
      const markdown = rewritePackage(page.markdown, DOCS_EXAMPLE_PACKAGE, pkg.name);
      for (const sectionPath of info.frameworkSections) {
        const found = findSection(markdown, sectionPath);
        if (!found) continue;
        usedFrameworkPage = true;
        excerpts.push({ path, markdown: found.text });
        const anchor = sectionPath[sectionPath.length - 1].toLowerCase().replace(/[^a-z0-9]+/g, '-');
        links.push(`${docsUrl(path)}#${anchor}`);
      }
    }
  }
  const pagePaths = info.pages.map((p) => p.replace('{e}', editor));
  const required = info.mustInclude ?? [];
  const missingFromFramework = required.filter((section) => !excerpts.some(({ markdown }) => findSection(markdown, section)));
  const standalone: GuidePart[] = [];
  if (!usedFrameworkPage || missingFromFramework.length > 0) {
    for (const path of pagePaths) {
      const page = await store.getPage(path);
      if (!page) continue;
      const markdown = rewritePackage(page.markdown, DOCS_EXAMPLE_PACKAGE, pkg.name);
      standalone.push({ path: page.path, markdown });
    }
  }
  if (!usedFrameworkPage) {
    excerpts.push(...standalone);
    for (const { path } of standalone) {
      sources.push(path);
      links.push(docsUrl(path));
    }
    if (framework && info.frameworkSections.length > 0 && pagePaths.length > 0) {
      out.push(
        `The ${FRAMEWORK_INFO[framework].label} page has no section for this feature, so the standalone page answers. Its examples use React; with a custom element, the same options go into the props object.`,
        '',
      );
    } else if (!framework && pagePaths.length > 0) {
      out.push(
        'These examples use React. For code in another framework, call get_feature_guide again with the framework.',
        '',
      );
    }
  } else {
    for (const path of pagePaths) links.push(docsUrl(path));
  }

  // When a framework chapter skips the contract, get just the missing sections
  // from the standalone pages and keep the remaining space for framework examples.
  const preferred = takeSections(usedFrameworkPage ? [...excerpts, ...standalone] : excerpts, required);
  for (const { path } of preferred) if (!sources.includes(path)) sources.push(path);
  const parts = shortenParts(preferred, BUDGET_TOTAL);
  const remaining = BUDGET_TOTAL - parts.reduce((sum, part) => sum + part.length, 0);
  if (remaining > 0) parts.push(...shortenParts(excerpts, remaining));

  if (info.readme) {
    // The add-on's own README is its documentation; the docs site has no page for it.
    const readme = types.package(info.readme as Parameters<TypesStore['package']>[0]).readme;
    parts.push(demoteTo(compact(readme, { budget: 6000, pagePath: `npm:${info.readme}` }).text, 2));
    links.push(`https://www.npmjs.com/package/@layermetry/${info.readme}`);
  }

  if (framework === 'angular' && parts.length) {
    out.push('In Angular, set these options through the custom element’s `[props]` binding. The examples below show the option shape.', '');
    links.push(frameworkDocsUrl(editor, framework));
  }
  out.push(...parts.flatMap((p) => [p, '']));
  for (const path of info.references ?? []) links.push(docsUrl(path.replace('{e}', editor)));
  out.push('## Docs', '');
  for (const link of [...new Set(links)]) out.push(`- ${link}`);
  if (pkg.name !== DOCS_EXAMPLE_PACKAGE) {
    out.push(
      '',
      `The docs write their examples with ${DOCS_EXAMPLE_PACKAGE}. The code above uses ${pkg.name}, which has the same API for this editor.`,
    );
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), sources };
}
