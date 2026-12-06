import { describe, expect, it } from 'vitest';
import { parseHeadings } from '../src/markdown.js';
import { connect, textOf } from './helpers.js';

const priorities = [
  ['export', 'Handling the export', 'Configuration'],
  ['ai-endpoint', 'Request format', 'Response format'],
  ['ui-customization', 'Panels', 'Toolbar buttons'],
] as const;

describe.each(priorities)('%s guide priorities', (feature, first, second) => {
  for (const editor of ['image', 'video']) {
    for (const framework of [undefined, 'nextjs']) {
      it(`puts both sections first for ${editor} / ${framework ?? 'standalone'}`, async () => {
        const { client } = await connect();
        try {
          const result = await client.callTool({ name: 'get_feature_guide',
            arguments: { feature, editor, ...(framework ? { framework } : {}) } });
          expect(result.isError).toBeFalsy();
          const { lines, headings } = parseHeadings(textOf(result));
          const sections = headings.filter(({ depth, text }) => depth === 2 && text !== 'Key facts');
          expect(sections.slice(0, 2).map(({ text }) => text)).toEqual([first, second]);
          for (const { line, end } of sections.slice(0, 2)) {
            expect(lines.slice(line + 1, end).join('\n').trim().length).toBeGreaterThan(40);
          }
        } finally {
          await client.close();
        }
      });
    }
  }
});

describe('coverage guides', () => {
  const cases = [
    ['layout', 'image', ['960 px', 'real height', 'full screen']],
    ['layout', 'video', ['768 px', 'starts dark', 'full screen']],
    ['context-menu', 'video', ['ui.generative.contextMenu', 'generateCaptions', 'regular.menu', 'maximum of 10', 'console warning']],
    ['mini-hud', 'video', ['itemActions', 'textAlign', 'subtitleStyle', 'starting in SDK 1.4.0', 'image editor has a mini HUD']],
    ['editor-settings', 'video', ['Customization Studio', 'onPreferenceChange', 'defaultTemplate', 'defaultVideo']],
    ['launch-checklist', 'image', ['HTTPS', 'onClose', 'onSaveTemplate', "img-src 'self' data: blob:", "media-src 'self' data: blob:", 'fonts.gstatic.com']],
    ['ai-assistant', 'video', ['POST {mediaApiUrl}/video-editor-chat', 'licence key', 'runChatTurn', 'not documented publicly yet']],
    ['upgrade', 'video', ['SDK 1.4.0 is published', 'audioAddFromUrl', 'gpuRendering', 'ui.preview', 'onPreviewFallback', 'downloadOnExport', 'keepScreenAwakeDuringExport', 'depthMapService', 'onMaskedEdit']],
  ] as const;

  it.each(cases)('%s / %s gives the developer the relevant details', async (feature, editor, expected) => {
    const { client } = await connect();
    try {
      const result = await client.callTool({ name: 'get_feature_guide', arguments: { feature, editor } });
      expect(result.isError).toBeFalsy();
      const text = textOf(result);
      for (const term of expected) expect(text).toContain(term);
    } finally {
      await client.close();
    }
  });

  it('setup uses the launch checklist CSP, including fonts and media', async () => {
    const { client } = await connect();
    try {
      const text = textOf(await client.callTool({
        name: 'get_setup_guide', arguments: { framework: 'javascript', editor: 'video' },
      }));
      for (const part of ["img-src 'self' data: blob:", "media-src 'self' data: blob:", 'fonts.googleapis.com', 'fonts.gstatic.com']) {
        expect(text).toContain(part);
      }
    } finally {
      await client.close();
    }
  });
});
