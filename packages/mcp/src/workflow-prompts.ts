import { completable, type McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

const CONTROL_SURFACES = ['rail', 'dock', 'selection', 'right-click', 'mini HUD', 'export panel'] as const;

const CONTROL_GUIDES = {
  rail: { guide: 'ui-customization', setting: 'ui.toolRail' },
  dock: { guide: 'ui-customization', setting: 'ui.dock' },
  selection: { guide: 'ui-customization', setting: 'ui.selection' },
  'right-click': { guide: 'context-menu', setting: 'ui.generative.contextMenu' },
  'mini HUD': { guide: 'mini-hud', setting: 'itemActions in the video editor' },
  'export panel': { guide: 'export', setting: 'the documented ui.exportOptions' },
} satisfies Record<(typeof CONTROL_SURFACES)[number], { guide: string; setting: string }>;

export const WORKFLOW_PROMPTS = [
  { name: 'brand-editor', title: 'Brand the editor', description: 'Apply your app’s colours, typography and logo.' },
  { name: 'customise-controls', title: 'Customise editor controls', description: 'Change the rail, dock, selection, right-click menu, mini HUD or export panel.' },
  { name: 'connect-ai', title: 'Connect your AI endpoint', description: 'Connect editor AI operations to a route on your own server.' },
  { name: 'prepare-launch', title: 'Prepare the editor for launch', description: 'Check the host app against the production launch checklist.' },
] as const;

function workflowMessage(lines: string[]) {
  return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text: lines.join('\n') } }] };
}

export function registerWorkflowPrompts(server: McpServer): void {
  const [brand, controls, ai, launch] = WORKFLOW_PROMPTS;

  server.registerPrompt(brand.name, { title: brand.title, description: brand.description }, () => workflowMessage([
    'Brand the Layermetry editor in this project.',
    '1. Find the existing editor mount, its framework and package. Read the app’s brand colours, fonts and logo from its design system or assets.',
    '2. Call get_feature_guide for theming and layout for each installed editor. Check the exact props with get_types.',
    '3. Apply theme, typography and logo to the existing editor mount.',
    '4. Build and check the editor in containers 390 px and 1280 px wide. Verify the logo, type and colours in each layout.',
  ]));

  const surfaceArg = completable(
    z.enum(CONTROL_SURFACES).describe('One of rail, dock, selection, right-click, mini HUD or export panel.'),
    (value) => CONTROL_SURFACES.filter((key) => key.startsWith(value ?? '')),
  );
  server.registerPrompt(controls.name, { title: controls.title, description: controls.description, argsSchema: z.object({ surface: surfaceArg }) },
    ({ surface }) => {
      const { guide, setting } = CONTROL_GUIDES[surface];
      return workflowMessage([
        'Customise a Layermetry editor control in this project.',
        '1. Find the existing editor mount, its framework and the package version.',
        `2. Call get_feature_guide for ${guide} for the installed editor. Use ${setting} where the guide says it is supported.`,
        '3. Apply the requested order, labels or visibility using documented IDs. Explain any option the current SDK does not provide.',
        '4. Check the requested control in its actual layout and make sure it still works with a keyboard.',
      ]);
    });

  server.registerPrompt(ai.name, { title: ai.title, description: ai.description }, () => workflowMessage([
    'Connect the Layermetry editor’s AI operations to this app’s backend.',
    '1. Find the app’s backend, editor mount, framework and package.',
    '2. Call get_feature_guide for ai-endpoint. Use read_doc for any remaining operation, request, response or error details.',
    '3. Add an /api/ai route that follows the documented request and response formats. Keep provider keys in server environment variables.',
    '4. Configure ai.endpointUrl on the editor. Check the route locally with showAiPlayground. If the task needs video chat, use the ai-assistant guide for that separate service.',
  ]));

  server.registerPrompt(launch.name, { title: launch.title, description: launch.description }, () => workflowMessage([
    'Prepare this app’s Layermetry editor for production review.',
    '1. Find the editor mount, framework and package version.',
    '2. Call get_feature_guide for launch-checklist for each installed editor.',
    '3. Check domain-bound production licensing, HTTPS, the Content Security Policy, media uploads, saving, closing and file delivery.',
    '4. Run local build and browser checks. Report what passed and what still needs checking before deployment.',
  ]));
}
