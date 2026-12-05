// Helpers that cut the docs Markdown into the small pieces the tools return.
//
// Why this exists: a framework page such as video/frameworks/vue.md is 465 KB,
// because it repeats every feature with complete example files. An assistant needs
// a few KB of it. These helpers find sections by their headings and shorten them.

export interface Heading {
  depth: number;
  text: string;
  /** Line index of the heading. */
  line: number;
  /** Line index where the section ends (the next heading of the same or a higher level). */
  end: number;
}

const FENCE = /^\s*(```|~~~)/;

/** Lists the headings of a page. Lines inside code blocks are skipped, because "# comment" in a shell block is not a heading. */
export function parseHeadings(markdown: string): { lines: string[]; headings: Heading[] } {
  const lines = markdown.split('\n');
  const headings: Heading[] = [];
  let inFence = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) inFence = !inFence;
    if (inFence) return;
    const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (match) headings.push({ depth: match[1].length, text: match[2].trim(), line: index, end: lines.length });
  });
  headings.forEach((heading, k) => {
    for (let j = k + 1; j < headings.length; j += 1) {
      if (headings[j].depth <= heading.depth) {
        heading.end = headings[j].line;
        break;
      }
    }
  });
  return { lines, headings };
}

function sameHeading(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Finds a section by a path of nested headings, for example ["Configuration", "Theming"].
 * Each heading must sit inside the one before it. A path of one heading prefers the
 * shallowest match, so "Troubleshooting" finds the page's own section and not a
 * small "Troubleshooting" inside a feature.
 */
export function findSection(markdown: string, path: string[]): { heading: Heading; text: string } | null {
  const { lines, headings } = parseHeadings(markdown);
  let candidates = headings;
  let found: Heading | null = null;
  for (const part of path) {
    const matches = candidates.filter((h) => sameHeading(h.text, part));
    if (matches.length === 0) return null;
    found = matches.reduce((best, h) => (h.depth < best.depth ? h : best), matches[0]);
    const parent = found;
    candidates = headings.filter((h) => h.line > parent.line && h.end <= parent.end && h.depth > parent.depth);
  }
  if (!found) return null;
  return { heading: found, text: lines.slice(found.line, found.end).join('\n').trimEnd() };
}

/** Accepts "A > B" or "A/B" as well as a single heading. */
export function parseSectionPath(section: string): string[] {
  return section
    .split(/\s*>\s*/)
    .map((part) => part.replace(/^#+\s*/, '').trim())
    .filter(Boolean);
}

/** The text before the first second-level heading: the title, the summary and the opening paragraphs. */
export function introOf(markdown: string): string {
  const { lines, headings } = parseHeadings(markdown);
  const first = headings.find((h) => h.depth >= 2);
  return lines.slice(0, first ? first.line : lines.length).join('\n').trim();
}

/** A table of contents with the size of each section, so an assistant can ask for one part. */
export function outline(markdown: string, maxDepth = 3): string {
  const { lines, headings } = parseHeadings(markdown);
  return headings
    .filter((h) => h.depth >= 2 && h.depth <= maxDepth)
    .map((h) => {
      const size = lines.slice(h.line, h.end).join('\n').length;
      return `${'  '.repeat(h.depth - 2)}- ${h.text} (${formatSize(size)})`;
    })
    .join('\n');
}

export function formatSize(chars: number): string {
  return chars < 1024 ? `${chars} B` : `${Math.round(chars / 1024)} KB`;
}

/** Drops the parts of a docs page that help a person in a browser but not an assistant. */
export function cleanForAssistant(markdown: string): string {
  return (
    markdown
      // Pictures carry no information for an assistant and are long single lines.
      .replace(/^\s*<img [^\n]*\/>\s*$/gm, '')
      // "Try it live" boxes link to the website demo.
      .replace(/<Tip>\s*\[Try it live\]\([^)]*\)\s*<\/Tip>\n?/g, '')
      // The source line is replaced by our own link.
      .replace(/^Source: https?:\/\/\S+\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
  );
}

interface Block {
  start: number;
  end: number;
  title: string;
}

/** Finds the <Accordion title="..."> blocks that sit outside code. */
function accordions(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let inFence = false;
  let open: { start: number; title: string } | null = null;
  let depth = 0;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) inFence = !inFence;
    if (inFence) return;
    const opening = /^\s*<Accordion\s+title="([^"]*)"/.exec(line);
    if (opening) {
      if (depth === 0) open = { start: index, title: opening[1] };
      depth += 1;
    }
    if (/^\s*<\/Accordion>/.test(line) && depth > 0) {
      depth -= 1;
      if (depth === 0 && open) {
        blocks.push({ start: open.start, end: index, title: open.title });
        open = null;
      }
    }
  });
  return blocks;
}

export interface CompactOptions {
  /** Target size in characters. */
  budget: number;
  /** The page path, used in the hints that say how to get what was left out. */
  pagePath: string;
  /**
   * false keeps all text after the example boxes are folded, even if it stays over
   * the budget. Used for setup code that the integration cannot work without.
   */
  allowCut?: boolean;
}

/** Cuts at the last paragraph break that fits, never inside a code block, so no fence is left open. */
function cutAtParagraph(text: string, budget: number): string {
  const lines = text.split('\n');
  let inFence = false;
  let size = 0;
  let lastSafe = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (FENCE.test(lines[i])) inFence = !inFence;
    size += lines[i].length + 1;
    if (size > budget) break;
    if (!inFence && lines[i].trim() === '') lastSafe = i;
  }
  return lines.slice(0, lastSafe).join('\n').trimEnd();
}

/**
 * Shortens a piece of docs until it fits the budget, in two steps:
 * 1. Complete example files inside "Complete example" boxes are replaced by one line
 *    that says how to read them. The short excerpts outside the boxes stay.
 * 2. If it is still too long, later subsections are replaced by a list of their
 *    headings, so the assistant knows they exist and can ask for them.
 */
export function compact(markdown: string, options: CompactOptions): { text: string; shortened: boolean } {
  let text = cleanForAssistant(markdown).trim();
  if (text.length <= options.budget) return { text, shortened: false };

  // Step 1: fold the complete example boxes, longest first, until the text fits.
  const lines = text.split('\n');
  const { headings } = parseHeadings(text);
  const blocks = accordions(lines)
    .filter((b) => /complete example/i.test(b.title))
    .sort((a, b) => b.end - b.start - (a.end - a.start));
  let size = text.length;
  const folded = new Map<number, Block>();
  for (const block of blocks) {
    if (size <= options.budget) break;
    const blockSize = lines.slice(block.start, block.end + 1).join('\n').length;
    folded.set(block.start, block);
    size -= blockSize;
  }
  if (folded.size > 0) {
    const out: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const block = folded.get(i);
      if (!block) {
        out.push(lines[i]);
        continue;
      }
      const owner = [...headings].reverse().find((h) => h.line < block.start);
      const where = owner ? `, section "${owner.text}"` : '';
      out.push(
        `> (Left out to keep this answer short: "${block.title}". Read it with read_doc path "${options.pagePath}"${where}, full: true.)`,
      );
      i = block.end;
    }
    text = out.join('\n');
  }
  if (text.length <= options.budget || options.allowCut === false) return { text, shortened: folded.size > 0 };

  // Step 2: keep whole subsections from the top while they fit, then list the rest.
  const parsed = parseHeadings(text);
  const top = parsed.headings[0]?.depth ?? 1;
  const children = parsed.headings.filter((h) => h.depth === top + 1);
  if (children.length === 0) {
    const name = parsed.headings[0]?.text;
    const where = name ? `, section "${name}"` : '';
    return {
      text: `${cutAtParagraph(text, options.budget)}\n\n> (Cut here to keep this answer short. Read the rest with read_doc path "${options.pagePath}"${where}, full: true.)`,
      shortened: true,
    };
  }
  const kept: string[] = [parsed.lines.slice(0, children[0].line).join('\n')];
  let used = kept[0].length;
  const skipped: string[] = [];
  for (const child of children) {
    const part = parsed.lines.slice(child.line, child.end).join('\n');
    if (skipped.length === 0 && used + part.length <= options.budget) {
      kept.push(part);
      used += part.length;
    } else {
      skipped.push(child.text);
    }
  }
  if (skipped.length > 0) {
    kept.push(
      `> More in this section, left out to keep this answer short: ${skipped.map((s) => `"${s}"`).join(', ')}. Read one with read_doc path "${options.pagePath}" and that section name.`,
    );
  }
  return { text: kept.join('\n').trim(), shortened: true };
}

/**
 * Replaces the universal package name used by the docs examples with the package
 * chosen for this editor. Only code is changed: fenced blocks and `inline code`.
 * Prose is left alone, because a sentence such as "use media-editor instead of
 * image-editor" would become nonsense.
 */
export function rewritePackage(markdown: string, from: string, to: string): string {
  if (from === to) return markdown;
  const lines = markdown.split('\n');
  let inFence = false;
  const escaped = from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const name = new RegExp(`${escaped}(?![\\w-])`, 'g');
  return lines
    .map((line) => {
      if (FENCE.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line.replace(name, to);
      return line.replace(/`[^`]*`/g, (code) => code.replace(name, to));
    })
    .join('\n');
}

export interface CodeBlock {
  info: string;
  code: string;
}

/** Lists the fenced code blocks with their info string, for example "tsx app/editor/page.tsx". */
export function codeBlocks(markdown: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  const lines = markdown.split('\n');
  let current: { info: string; indent: number; body: string[] } | null = null;
  for (const line of lines) {
    const fence = /^(\s*)(```|~~~)(.*)$/.exec(line);
    if (fence && !current) {
      current = { info: fence[3].trim(), indent: fence[1].length, body: [] };
      continue;
    }
    if (fence && current) {
      blocks.push({ info: current.info, code: current.body.join('\n') });
      current = null;
      continue;
    }
    if (current) current.body.push(line.slice(Math.min(current.indent, line.length - line.trimStart().length)));
  }
  return blocks;
}

export interface TextPart {
  text: string;
  /** Character position where this part starts, in the whole text. */
  start: number;
  /** Character position just after this part. Equal to total when nothing follows. */
  end: number;
  total: number;
  /** True when the cut fell inside a code block, because one code block was longer than the limit. */
  cutInsideCode: boolean;
}

/**
 * Returns one part of a long text: at most `limit` characters from `offset`.
 *
 * Why parts: some docs pages are very large (video/frameworks/laravel is about 854,000
 * characters). An assistant cannot take that in one answer, and Claude Code moves any
 * answer over 50,000 characters into a file. So a long page or section is read in parts,
 * and every part says where the next one starts.
 *
 * The cut is made at a blank line outside code blocks when one exists in the part, so a
 * code example is not split. Only when one code block alone is longer than the limit is
 * it cut at a line end, and the part says so.
 */
export function textPart(text: string, offset: number, limit: number): TextPart {
  const total = text.length;
  const start = Math.min(Math.max(0, offset), total);
  if (total - start <= limit) return { text: text.slice(start), start, end: total, total, cutInsideCode: false };
  const window = text.slice(start, start + limit);
  // Fences are counted from the start of the whole text, so a part that begins inside a
  // code block knows it.
  let inFence = (text.slice(0, start).match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1;
  let lastSafe = -1;
  let lastLineEnd = -1;
  let position = 0;
  const lines = window.split('\n');
  // The last line may be incomplete, so it is never a cut point.
  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    position += line.length + 1;
    lastLineEnd = position;
    if (!inFence && line.trim() === '') lastSafe = position;
  }
  const cut = lastSafe > 0 ? lastSafe : lastLineEnd > 0 ? lastLineEnd : window.length;
  return { text: window.slice(0, cut), start, end: start + cut, total, cutInsideCode: lastSafe <= 0 };
}
