import { describe, expect, it } from 'vitest';
import { FEATURES, FEATURE_INFO, FRAMEWORKS } from '../src/catalog.js';
import { connect, layermetryImports, missingExports, textOf } from './helpers.js';

describe('the MCP surface', () => {
  it('lists six tools and seven prompts, and carries instructions', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_feature_guide', 'get_setup_guide', 'get_types', 'list_options', 'read_doc', 'search_docs']);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(true);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(['add-editor', 'add-feature', 'brand-editor', 'connect-ai', 'customise-controls', 'overview', 'prepare-launch']);
    expect(client.getInstructions()).toContain('get_setup_guide');
  });

  it('list_options shows every framework, package and starter', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'list_options', arguments: {} }));
    for (const f of FRAMEWORKS) expect(text).toContain(`| ${f} |`);
    for (const name of ['@layermetry/image-editor', '@layermetry/video-editor', '@layermetry/media-editor', '@layermetry/print-export', '@layermetry/localisation', 'react-video-editor-starter']) {
      expect(text).toContain(name);
    }
  });
});

describe('get_feature_guide', () => {
  for (const feature of FEATURES) {
    for (const editor of FEATURE_INFO[feature].editors) {
      for (const framework of [undefined, 'nextjs', 'vue', 'rails'] as const) {
        it(`${feature} / ${editor} / ${framework ?? 'no framework'}`, async () => {
          const { client } = await connect();
          const result = await client.callTool({
            name: 'get_feature_guide',
            arguments: { feature, editor, ...(framework ? { framework } : {}) },
          });
          const text = textOf(result);
          expect(result.isError).toBeFalsy();
          // Some real docs text, not only our header and facts.
          expect(text.length).toBeGreaterThan(1200);
          expect(text.length).toBeLessThan(32 * 1024);
          expect(text).not.toMatch(/\bAngular\b/);
          expect(missingExports(layermetryImports(text))).toEqual([]);
        });
      }
    }
  }

  it('uses the framework page when a framework is given', async () => {
    const { client } = await connect();
    const vue = textOf(await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'theming', editor: 'video', framework: 'vue' } }));
    expect(vue).toContain(':props.prop');
    expect(vue).toContain('https://layermetry.com/docs/video/frameworks/vue#theming');
    const react = textOf(await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'theming', editor: 'video' } }));
    expect(react).toContain('VideoEditor');
  });

  it('refuses a video-only feature for the image editor', async () => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'captions', editor: 'image' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('video editor only');
  });

  it('agent-tools names the real API and the honest status of the runtime', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'agent-tools', editor: 'video' } }));
    for (const name of ['toolContracts', 'executeTool', 'createHeadlessChatRuntime', 'onChatEvent']) expect(text).toContain(name);
    expect(text).toMatch(/coming soon/i);
  });

  it('localisation comes from the add-on README', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'localisation', editor: 'image' } }));
    expect(text).toContain('createLocalisation');
    expect(text).toContain('@layermetry/localisation/locales/de');
  });

  it('ai-endpoint keeps the key facts', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'get_feature_guide', arguments: { feature: 'ai-endpoint', editor: 'image', framework: 'nextjs' } }));
    expect(text).toContain("endpointUrl: '/api/ai'");
    expect(text).toContain('aiProxyUrl');
    expect(text).toMatch(/vendor key/);
  });
});

describe('search_docs, read_doc and get_types', () => {
  it('search_docs finds the licence error', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'search_docs', arguments: { query: 'License Validation Failed' } }));
    expect(text).toMatch(/license/i);
    expect(text).toContain('read_doc path');
  });

  it('search_docs respects the editor filter', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'search_docs', arguments: { query: 'captions from speech', editor: 'video' } }));
    expect(text).toContain('video/');
    expect(text).not.toMatch(/read_doc path: "image\//);
  });

  it('read_doc returns an outline for a large page and a section on request', async () => {
    const { client } = await connect();
    const outline = textOf(await client.callTool({ name: 'read_doc', arguments: { path: 'video/frameworks/vue' } }));
    expect(outline).toContain('too long to return whole');
    const section = textOf(await client.callTool({ name: 'read_doc', arguments: { path: 'https://layermetry.com/docs/video/frameworks/vue', section: 'Configuration > Theming' } }));
    expect(section).toContain('### Theming');
    expect(section.length).toBeLessThan(16 * 1024);
  });

  it('read_doc explains a missing page', async () => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'read_doc', arguments: { path: 'video/frameworks/angular' } });
    expect(result.isError).toBe(true);
  });

  it('get_types returns a real declaration with its comment', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'get_types', arguments: { name: 'VideoEditorProps' } }));
    expect(text).toContain('licenseKey');
    expect(text).toContain('Exported: yes');
    const fn = textOf(await client.callTool({ name: 'get_types', arguments: { name: 'createHeadlessChatRuntime', package: 'video-editor' } }));
    expect(fn).toContain('export declare function createHeadlessChatRuntime(options: HeadlessChatRuntimeOptions): HeadlessChatRuntime;');
  });

  it('identifies the actual entry point for a React-only export', async () => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'get_types', arguments: { name: ' VideoEditor ', package: 'video-editor' } });
    const text = textOf(result);
    expect(text).toContain('Import it from "@layermetry/video-editor/react".');
    expect(text).not.toContain('Import it from "@layermetry/video-editor"');
  });

  it('get_types suggests names when the name is wrong', async () => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'get_types', arguments: { name: 'VideoEditorProp' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('VideoEditorProps');
  });

  it('get_types does not find a prop name that does not exist (aiProxyUrl)', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'get_types', arguments: { name: 'EditorAIConfig' } }));
    expect(text).not.toContain('aiProxyUrl');
  });
});

describe('prompts', () => {
  it('add-editor carries the framework and editor into the instructions', async () => {
    const { client } = await connect();
    const prompt = await client.getPrompt({ name: 'add-editor', arguments: { framework: 'nextjs', editor: 'image' } });
    const text = (prompt.messages[0].content as { text: string }).text;
    expect(text).toContain('Framework: nextjs.');
    expect(text).toContain('Editor: image.');
    expect(text).toContain('get_setup_guide');
  });

  it('add-editor without arguments asks the assistant to detect the framework', async () => {
    const { client } = await connect();
    const prompt = await client.getPrompt({ name: 'add-editor', arguments: {} });
    const text = (prompt.messages[0].content as { text: string }).text;
    expect(text).toContain('find it from the project files');
  });

  it('completes framework names', async () => {
    const { client } = await connect();
    const result = await client.complete({ ref: { type: 'ref/prompt', name: 'add-editor' }, argument: { name: 'framework', value: 're' } });
    expect(result.completion.values).toEqual(['react-19', 'react-18']);
  });
});

describe('search_docs hints', () => {
  it('every hint for a section names the section, so read_doc returns only that part', async () => {
    const { client } = await connect();
    const text = textOf(await client.callTool({ name: 'search_docs', arguments: { query: 'export progress event', editor: 'video' } }));
    const hints = text.split('\n').filter((line) => line.includes('read_doc path'));
    expect(hints.length).toBeGreaterThan(2);
    expect(hints.filter((line) => line.includes('section:')).length).toBeGreaterThan(hints.length / 2);
    // Following the first hint really returns that section.
    const match = /read_doc path: "([^"]+)", section: "([^"]+)"/.exec(text);
    expect(match).not.toBeNull();
    const result = await client.callTool({ name: 'read_doc', arguments: { path: match![1], section: match![2] } });
    expect(result.isError).toBeFalsy();
  });
});
