// A small full-text search over the docs, cut into sections.
//
// Why not search every framework page in full: each of the 20 framework pages
// repeats the same feature sections, so one question would return the same
// paragraph 20 times. The index therefore takes the feature text from the
// standalone pages, and from each framework page only the sections that exist
// nowhere else (installation, usage, the stack's own notes, troubleshooting).

import { cleanForAssistant, parseHeadings } from './markdown.js';

const SHARED_FRAMEWORK_SECTIONS = new Set(
  ['configuration', 'content', 'styling and export', 'ai assistant', 'programmatic editing', 'media utilities', 'additional resources'],
);

const STOP_WORDS = new Set(
  'a an and are as at be by can do does for from how i in is it my of on or the this to use what when where which with you your'.split(' '),
);

export interface Chunk {
  path: string;
  heading: string;
  /** Parent headings, for example "Configuration > Theming". */
  trail: string;
  text: string;
  editor: string;
  /** True for the text before the first section: the whole page is the answer. */
  isIntro?: boolean;
}

export interface SearchHit extends Chunk {
  score: number;
  snippet: string;
}

function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9_.-]*[a-z0-9]|[a-z0-9]/g) ?? []).filter((t) => !STOP_WORDS.has(t));
}

export function chunkPage(path: string, markdown: string): Chunk[] {
  const isFrameworkPage = /\/frameworks\/[^/]+$/.test(path);
  const clean = cleanForAssistant(markdown);
  const { lines, headings } = parseHeadings(clean);
  const editor = path.startsWith('video/') ? 'video' : path.startsWith('image/') ? 'image' : '';
  const chunks: Chunk[] = [];
  const title = headings.find((h) => h.depth === 1)?.text ?? path;

  // Each chunk is a section of depth 2 or 3, without its own subsections, so the
  // snippet shown is close to the words that matched.
  const usable = headings.filter((h) => h.depth >= 2 && h.depth <= 3);
  const firstUsable = usable[0]?.line ?? lines.length;
  const intro = lines.slice(0, firstUsable).join('\n');
  chunks.push({ path, heading: title, trail: title, text: intro, editor, isIntro: true });

  for (const heading of usable) {
    const parents = headings.filter((h) => h.depth < heading.depth && h.line < heading.line && h.end >= heading.end);
    const topLevel = parents.find((p) => p.depth === 2) ?? (heading.depth === 2 ? heading : undefined);
    if (isFrameworkPage && topLevel && SHARED_FRAMEWORK_SECTIONS.has(topLevel.text.toLowerCase())) continue;
    const next = usable.find((h) => h.line > heading.line);
    const end = Math.min(heading.end, next ? next.line : lines.length);
    chunks.push({
      path,
      heading: heading.text,
      trail: [...parents.filter((p) => p.depth >= 2).map((p) => p.text), heading.text].join(' > '),
      text: lines.slice(heading.line, end).join('\n'),
      editor,
    });
  }
  return chunks;
}

export class SearchIndex {
  private chunks: Chunk[] = [];
  private docFreq = new Map<string, number>();
  private chunkTokens: Array<Map<string, number>> = [];
  private headingTokens: Array<Set<string>> = [];

  constructor(pages: Record<string, string>) {
    for (const [path, markdown] of Object.entries(pages)) this.chunks.push(...chunkPage(path, markdown));
    for (const chunk of this.chunks) {
      const counts = new Map<string, number>();
      for (const t of tokens(chunk.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
      this.chunkTokens.push(counts);
      this.headingTokens.push(new Set(tokens(`${chunk.trail} ${chunk.path.replace(/[/-]/g, ' ')}`)));
      for (const t of counts.keys()) this.docFreq.set(t, (this.docFreq.get(t) ?? 0) + 1);
    }
  }

  get size(): number {
    return this.chunks.length;
  }

  search(query: string, options: { editor?: string; limit?: number } = {}): SearchHit[] {
    const terms = [...new Set(tokens(query))];
    if (terms.length === 0) return [];
    const total = this.chunks.length;
    const hits: SearchHit[] = [];
    this.chunks.forEach((chunk, index) => {
      if (options.editor && chunk.editor && chunk.editor !== options.editor) return;
      const counts = this.chunkTokens[index];
      const heads = this.headingTokens[index];
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const tf = counts.get(term) ?? 0;
        const inHeading = heads.has(term);
        if (tf === 0 && !inHeading) continue;
        matched += 1;
        const idf = Math.log(1 + total / (1 + (this.docFreq.get(term) ?? 0)));
        // A saturating term count (like BM25), so a long section that repeats a word
        // does not beat a short section about exactly that word.
        score += idf * ((tf * 2.2) / (tf + 1.2)) + (inHeading ? idf * 2 : 0);
      }
      if (matched === 0) return;
      // Sections that match every word of the question rank first.
      score *= matched / terms.length;
      hits.push({ ...chunk, score, snippet: snippet(chunk.text, terms) });
    });
    hits.sort((a, b) => b.score - a.score);
    // One hit per section path, so the same text from two pages does not fill the list.
    const seen = new Set<string>();
    const unique: SearchHit[] = [];
    for (const hit of hits) {
      const key = `${hit.path}#${hit.trail}`;
      const textKey = hit.text.slice(0, 200);
      if (seen.has(key) || seen.has(textKey)) continue;
      seen.add(key);
      seen.add(textKey);
      unique.push(hit);
      if (unique.length >= (options.limit ?? 8)) break;
    }
    return unique;
  }
}

function snippet(text: string, terms: string[]): string {
  const body = text.split('\n').slice(1).join(' ').replace(/\s+/g, ' ').trim();
  const lower = body.toLowerCase();
  let at = -1;
  for (const term of terms) {
    at = lower.indexOf(term);
    if (at >= 0) break;
  }
  const start = Math.max(0, at - 120);
  const piece = body.slice(start, start + 320);
  return `${start > 0 ? '…' : ''}${piece}${start + 320 < body.length ? '…' : ''}`;
}
