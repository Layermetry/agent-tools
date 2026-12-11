import type { McpServer } from '@modelcontextprotocol/server';
import { WORKFLOW_PROMPTS } from './workflow-prompts.js';

const INTRO = 'Layermetry is a documentation and setup server for the image and video editing SDKs for web apps.';
const SCOPE = 'Running the editor, editing files and accessing project code are outside this server’s scope.';

const GROUPS = [
  '- Get started — `get_setup_guide` and `list_options` help you install and mount an editor in your framework.',
  '- Customise and build — `get_feature_guide` and the prompts cover branding, layout, menus, right-click, mini HUD, export, AI, editor settings and launch.',
  '- Look things up — `search_docs`, `read_doc` and `get_types` find docs sections and give exact TypeScript types and imports.',
].join('\n');

export const SERVER_INSTRUCTIONS = `What this server is
${INTRO}
${GROUPS}
${SCOPE}

Find the framework from the project files before giving setup code. For a mobile app (react-native or expo in package.json, pubspec.yaml, native iOS or Android), install nothing: call list_options and give its mobile answer. In package.json, check Next.js before React 19 or 18, then Vue, Svelte, Electron or @angular/core. Check Gemfile for Rails, composer.json for Laravel and .csproj with .razor for Blazor. Use javascript for plain HTML or another web stack. Ask which editor (image, video or both) if unclear.

Call get_setup_guide with the framework and editor. If package.json already lists @layermetry/media-editor, @layermetry/video-editor or @layermetry/image-editor, pass that package as package and never install a second one. Follow its package, mount, server-rendering and cleanup steps. Always pass onExport so the host receives the file and the user has Save & Exit. Give the container a real height and check it in the running app.

Use get_feature_guide for specific features. Call get_types, search_docs or read_doc for exact APIs. Match the SDK types to the installed version. Use the licence environment variable named in the setup guide. Leave .env files and other secrets unread.

For AI operations, use ai.endpointUrl and keep provider keys on your server. The built-in video assistant uses a separate chat endpoint.`;

export function registerOverviewPrompt(server: McpServer): void {
  server.registerPrompt('overview', {
    title: 'Overview of Layermetry tools',
    description: 'See which tools and prompts help you set up, customise and launch the editor.',
  }, () => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      'Explain the Layermetry tools in plain English using this overview.',
      '',
      INTRO,
      GROUPS,
      SCOPE,
      '',
      'Prompts you can choose',
      '- `add-editor` installs and mounts an editor for the app’s framework.',
      '- `add-feature` adds one feature to an existing editor.',
      ...WORKFLOW_PROMPTS.map(({ name, description }) => `- \`${name}\` — ${description}`),
      '- `overview` lists the tools and prompts and when to use them.',
    ].join('\n') } }],
  }));
}
