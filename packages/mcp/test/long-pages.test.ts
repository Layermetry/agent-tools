// Some docs pages are very large: video/frameworks/laravel is about 854,000 characters.
// read_doc must never hand an assistant more than it can take in one answer (Claude
// Code moves answers over 50,000 characters into a file, review N9), and it must say
// when more follows and how to get it.

import { describe, expect, it } from 'vitest';
import { cleanForAssistant, findSection, textPart } from '../src/markdown.js';
import { MAX_ANSWER_CHARS, READ_PART_CHARS } from '../src/server.js';
import { testDocs } from './docs-site.js';
import { connect, textOf } from './helpers.js';

const LARGE = 'video/frameworks/laravel';

describe('read_doc on very large pages', () => {
  it('the test page really is large', () => {
    expect(testDocs().pages[LARGE].length).toBeGreaterThan(500_000);
  });

  it('without a section, returns the list of sections with sizes, well under the limit', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'read_doc', arguments: { path: LARGE } }));
    expect(text.length).toBeLessThan(20_000);
    expect(text).toContain('too long to return whole');
    expect(text).toMatch(/- Configuration \(\d+ KB\)/);
    expect(text).toContain('full: true');
  });

  it('a large section by name comes back shortened, and names what it left out', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'read_doc', arguments: { path: LARGE, section: 'Configuration' } }));
    expect(text.length).toBeLessThan(20_000);
    expect(text).toMatch(/left out to keep this answer short/i);
  });

  it('full: true walks the whole page in parts; each part is under the limit, and together they are the page', async () => {
    const { client } = await connect();
    const whole = cleanForAssistant(testDocs().pages[LARGE]).trim();
    let offset = 0;
    let joined = '';
    let parts = 0;
    for (;;) {
      const text = textOf(await client.callTool({ name: 'read_doc', arguments: { path: LARGE, full: true, offset } }));
      parts += 1;
      expect(text.length).toBeLessThan(MAX_ANSWER_CHARS);
      // The part ends with "\n\n> More follows..." or "\n\n> This is the last part...".
      joined += text.slice(0, text.lastIndexOf('\n\n> '));
      const next = /offset: (\d+)\./.exec(text);
      if (!next) {
        expect(text).toContain('This is the last part');
        break;
      }
      expect(text).toContain('More follows.');
      offset = Number(next[1]);
      expect(parts).toBeLessThan(100);
    }
    expect(parts).toBeGreaterThan(10);
    expect(joined).toBe(whole);
  });

  it('full: true on one section pages through that section only', async () => {
    const { client } = await connect();
    const first = textOf(await client.callTool({ name: 'read_doc', arguments: { path: LARGE, section: 'Configuration', full: true } }));
    expect(first.length).toBeLessThan(MAX_ANSWER_CHARS);
    expect(first.startsWith('## Configuration')).toBe(true);
    expect(first).toContain(`read_doc path "${LARGE}", section "Configuration", full: true, offset: `);
  });

  it('a short page with full: true says it is whole', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'read_doc', arguments: { path: 'video/license-keys', full: true } }));
    expect(text).toMatch(/This is the whole page \([\d,]+ characters\)\./);
  });
});

describe('textPart', () => {
  it('cuts at a blank line outside code, never inside a code block', () => {
    const block = ['```ts', 'const a = 1;', '', 'const b = 2;', '```'].join('\n');
    const text = ['Intro.', '', block, '', 'After.', '', 'More text here.'].join('\n');
    const part = textPart(text, 0, text.indexOf('const b') + 3);
    expect(part.text).toBe('Intro.\n\n');
    expect(part.cutInsideCode).toBe(false);
  });

  it('a code block longer than the limit is cut at a line end, and says so', () => {
    const text = ['```', ...Array.from({ length: 50 }, (_, i) => `line ${i}`), '```'].join('\n');
    const part = textPart(text, 0, 100);
    expect(part.cutInsideCode).toBe(true);
    expect(part.text.endsWith('\n')).toBe(true);
    expect(part.end).toBeLessThanOrEqual(100);
  });

  it('the server limit for one part stays well under 50,000 characters', () => {
    expect(READ_PART_CHARS).toBeLessThanOrEqual(40_000);
    expect(MAX_ANSWER_CHARS).toBeLessThan(50_000);
  });

  it('the Configuration section of the large page is itself larger than one part', () => {
    const found = findSection(testDocs().pages[LARGE], ['Configuration']);
    expect(found!.text.length).toBeGreaterThan(READ_PART_CHARS);
  });
});
