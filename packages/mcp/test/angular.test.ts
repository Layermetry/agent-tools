import { describe, expect, it } from 'vitest';
import { connect, textOf } from './helpers.js';

describe('Angular uses the examples in the JavaScript framework docs', () => {
  it.each(['image', 'video', 'both'])('returns Angular mount code for %s', async (editor) => {
    const { client } = await connect();
    const result = await client.callTool({ name: 'get_setup_guide', arguments: { framework: 'angular', editor } });
    expect(result.isError).toBeFalsy();
    const answer = textOf(result);
    expect(answer).toContain('CUSTOM_ELEMENTS_SCHEMA');
    expect(answer).toContain('[props]="editorProps"');
    expect(answer).toContain('#angular');
    expect(answer).not.toContain('## Script tag');
  });

  it('offers Angular in discovery and the add-editor prompt', async () => {
    const { client } = await connect();
    const tools = (await client.listTools()).tools;
    const setup = tools.find((tool) => tool.name === 'get_setup_guide');
    expect(setup?.inputSchema.properties?.framework).toMatchObject({ enum: expect.arrayContaining(['angular']) });
    expect(textOf(await client.callTool({ name: 'list_options', arguments: {} }))).toContain('| angular | Angular |');
    const prompt = await client.getPrompt({ name: 'add-editor', arguments: { framework: 'angular', editor: 'image' } });
    expect(prompt.messages[0].content).toMatchObject({ type: 'text', text: expect.stringContaining('Framework: angular.') });
  });

  it('allows the Angular section to be found and read', async () => {
    const { client } = await connect();
    const hits = await client.callTool({ name: 'search_docs', arguments: { query: 'Angular CUSTOM_ELEMENTS_SCHEMA', editor: 'video' } });
    expect(textOf(hits)).toContain('Angular');
    const section = await client.callTool({ name: 'read_doc', arguments: { path: 'video/frameworks/javascript', section: 'Angular' } });
    expect(textOf(section)).toContain('CUSTOM_ELEMENTS_SCHEMA');
  });

  it('explains how feature options map to Angular', async () => {
    const { client } = await connect();
    const guide = await client.callTool({
      name: 'get_feature_guide',
      arguments: { feature: 'theming', editor: 'video', framework: 'angular' },
    });
    expect(guide.isError).toBeFalsy();
    expect(textOf(guide)).toContain('`[props]`');
  });
});
