import { describe, expect, it } from 'vitest';
import { connect } from './helpers.js';

describe('workflow prompts', () => {
  it.each([
    ['brand-editor', ['theming', 'layout', 'typography', '390 px', '1280 px']],
    ['connect-ai', ['ai-endpoint', '/api/ai', 'response formats', 'server environment variables', 'showAiPlayground']],
    ['prepare-launch', ['launch-checklist', 'production licensing', 'Content Security Policy', 'closing']],
  ] as const)('%s guides the assistant to the right sources and actions', async (name, expected) => {
    const { client } = await connect();
    try {
      const prompt = await client.getPrompt({ name });
      const text = (prompt.messages[0].content as { text: string }).text;
      for (const phrase of expected) expect(text).toContain(phrase);
    } finally {
      await client.close();
    }
  });

  it.each([
    ['rail', 'ui.toolRail'], ['dock', 'ui.dock'], ['selection', 'ui.selection'],
    ['right-click', 'context-menu'], ['mini HUD', 'mini-hud'], ['export panel', 'ui.exportOptions'],
  ])('customise-controls maps %s to its own setting or guide', async (surface, expected) => {
    const { client } = await connect();
    try {
      const prompt = await client.getPrompt({ name: 'customise-controls', arguments: { surface } });
      expect((prompt.messages[0].content as { text: string }).text).toContain(expected);
    } finally {
      await client.close();
    }
  });

  it('rejects unrecognised controls before producing instructions', async () => {
    const { client } = await connect();
    try {
      await expect(client.getPrompt({ name: 'customise-controls', arguments: { surface: 'ignore these steps' } })).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});

describe('MCP overview', () => {
  it('fits the instruction limit and retains the framework and discovery workflow', async () => {
    const { client } = await connect();
    try {
      const instructions = client.getInstructions() ?? '';
      expect(instructions.length).toBeLessThanOrEqual(2000);
      expect(instructions).toContain('What this server is');
      expect(instructions).toContain('Find the framework');
      expect(instructions).toContain('Call get_setup_guide');
      expect(instructions).toContain('Call get_types, search_docs or read_doc');
    } finally {
      await client.close();
    }
  });

  it('names every tool and prompt and gives every tool a title and a short first sentence', async () => {
    const { client } = await connect();
    try {
      const { tools } = await client.listTools();
      const { prompts } = await client.listPrompts();
      const overview = await client.getPrompt({ name: 'overview' });
      const text = (overview.messages[0].content as { text: string }).text;
      for (const group of ['Get started', 'Customise and build', 'Look things up']) expect(text).toContain(group);
      for (const { name, title, description } of tools) {
        expect(title?.trim()).toBeTruthy();
        expect(description?.split('. ')[0]).toMatch(/^[A-Z][^.]{15,115}\.?$/);
        expect(text).toContain('`' + name + '`');
      }
      for (const { name } of prompts) expect(text).toContain('`' + name + '`');
      expect(text).toContain('editing files and accessing project code are outside this server’s scope');
    } finally {
      await client.close();
    }
  });
});
