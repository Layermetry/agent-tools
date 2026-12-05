// Splits the docs site's llms-full.txt into its pages.
//
// Why: llms-full.txt holds every docs page in one file (about 10.8 MB of text, about
// 2 MB on the wire because the site compresses it). One request gives the search index
// every page, instead of 125 separate requests. Each page in the file is the same
// Markdown that /docs/md/<path>.md serves: checked on 4 December 2026, all 125 pages
// were identical.
//
// The file looks like this. Pages are separated by a line "---", and every page starts
// with its title, its one-line summary and a "Source:" line that names its address:
//
//   # Video editor
//
//   > Features, supported frameworks, and requirements of the video editor.
//
//   Source: https://layermetry.com/docs/video/overview
//
//   ...page text...
//
//   ---
//
//   # Quickstart
//   ...
//
// A "---" line can also appear inside a page (a Markdown divider), so the split does not
// trust it alone. A page starts at a "# " title line that has a "Source:" line for this
// docs site within the next few lines.

/** How many lines below the title the "Source:" line may be. */
const SOURCE_WITHIN_LINES = 8;

/**
 * Any site's docs address counts, not only layermetry.com: a test or staging copy of
 * the site serves the same file, whose Source lines may name the public address.
 */
const SOURCE_LINE = /^Source: https?:\/\/[^/\s]+\/docs(\/[^\s]*)?\s*$/;

export function splitFullText(text: string): Record<string, string> {
  const lines = text.split('\n');
  const sourceLine = SOURCE_LINE;
  const starts: Array<{ path: string; line: number }> = [];
  // Code fences are not tracked on purpose: one unclosed fence in one page would hide
  // every later page. A "Source:" line for this site, under a "# " title, inside a code
  // block, does not occur in the docs.
  for (let i = 0; i < lines.length; i += 1) {
    const match = sourceLine.exec(lines[i]);
    if (!match) continue;
    // The title is the nearest "# " line above the Source line.
    let title = i - 1;
    while (title >= 0 && i - title <= SOURCE_WITHIN_LINES && !/^# /.test(lines[title])) title -= 1;
    if (title < 0 || i - title > SOURCE_WITHIN_LINES) continue;
    const path = (match[1] ?? '').replace(/^\//, '').replace(/\/$/, '');
    starts.push({ path, line: title });
  }
  const pages: Record<string, string> = {};
  starts.forEach((start, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].line : lines.length;
    const body = lines.slice(start.line, end);
    // Drop the separator and the blank lines between this page and the next.
    while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
    if (body.length > 0 && body[body.length - 1].trim() === '---') body.pop();
    while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
    // The docs home page has no path. It only links to the two editors, so it is left out.
    if (start.path) pages[start.path] = `${body.join('\n')}\n`;
  });
  return pages;
}
