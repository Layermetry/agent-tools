// The fixed facts the tools are built on: which frameworks and editors exist,
// which npm package and starter belongs to each, and which docs pages explain
// each feature.
//
// These lists are enums in the tool schemas. That is deliberate: an assistant
// cannot ask for a framework outside the catalogue because
// the call is rejected before any code runs.

export const DOCS_SITE = 'https://layermetry.com/docs';

export const FRAMEWORKS = [
  'react-19',
  'react-18',
  'nextjs',
  'vue',
  'svelte',
  'javascript',
  'angular',
  'electron',
  'rails',
  'laravel',
  'blazor',
] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const EDITORS = ['image', 'video', 'both'] as const;
export type EditorChoice = (typeof EDITORS)[number];

/** The two editors that have their own docs. "both" is served from these two. */
export type DocsEditor = 'image' | 'video';

export interface FrameworkInfo {
  id: Framework;
  label: string;
  /** How the editor is placed on the page in this stack. */
  route: 'react-component' | 'custom-element';
  /** How an assistant recognises this stack from the project's files. */
  detect: string;
  /** Short facts that matter for this stack and are easy to miss. */
  notes: string[];
}

/**
 * Mobile apps. A React Native app's package.json lists "react" too, so without this check it looks
 * like a React website, and the assistant installs a web editor that cannot run in it.
 * The wording follows the docs pages frameworks/react-native, flutter, ios and android.
 */
export const MOBILE_APP_SIGNS =
  '"react-native" or "expo" in package.json, a pubspec.yaml, or a native iOS or Android project';
export const MOBILE_APP_MESSAGE =
  'Layermetry for mobile apps is not public yet, and it needs a paid licence. React Native is available on request, with the Enterprise plan or as an add-on to the Business plan: https://layermetry.com/contact?plan=enterprise. Flutter, native iOS and native Android are not supported yet. The web editor works in a website, including in a phone browser.';
/** The line at the top of the guides that a mobile app could be mistaken for. */
const NOT_A_MOBILE_APP =
  `Stop if this is a mobile app (${MOBILE_APP_SIGNS}). This guide is for websites only. Install nothing, and tell the developer: "${MOBILE_APP_MESSAGE}"`;

export const FRAMEWORK_INFO: Record<Framework, FrameworkInfo> = {
  'react-19': {
    id: 'react-19',
    label: 'React 19',
    route: 'react-component',
    detect: 'package.json depends on "react" 19, and not on "next", "react-native" or "expo" (for example a Vite app).',
    notes: [NOT_A_MOBILE_APP],
  },
  'react-18': {
    id: 'react-18',
    label: 'React 18',
    route: 'react-component',
    detect: 'package.json depends on "react" 18, and not on "next", "react-native" or "expo".',
    notes: [
      NOT_A_MOBILE_APP,
      'The editor runs on its own copy of React inside the package, so a React 18 app can host it.',
    ],
  },
  nextjs: {
    id: 'nextjs',
    label: 'Next.js',
    route: 'react-component',
    detect: 'package.json depends on "next". Use this guide for both the App Router and the Pages Router.',
    notes: [
      'The editor needs the browser. Load the component with next/dynamic and { ssr: false } inside a file that starts with "use client". A plain import breaks server rendering.',
    ],
  },
  vue: {
    id: 'vue',
    label: 'Vue 3',
    route: 'custom-element',
    detect: 'package.json depends on "vue" 3 (also Nuxt: load the editor on the client only).',
    notes: [
      'Tell the Vue compiler that tags starting with "media-editor-" are custom elements, and pass options with :props.prop.',
    ],
  },
  svelte: {
    id: 'svelte',
    label: 'Svelte 5',
    route: 'custom-element',
    detect: 'package.json depends on "svelte" 5 (also SvelteKit: import the editor in the browser only).',
    notes: [],
  },
  javascript: {
    id: 'javascript',
    label: 'Plain JavaScript',
    route: 'custom-element',
    detect: 'No supported framework: plain HTML, a static site, or another build tool. Not a mobile app.',
    notes: [
      NOT_A_MOBILE_APP,
      'Without a build tool, import the file by its path (node_modules/.../dist/embed.modern.js) in a <script type="module">. A bare package name does not resolve in the browser.',
    ],
  },
  angular: {
    id: 'angular',
    label: 'Angular',
    route: 'custom-element',
    detect: 'package.json depends on "@angular/core".',
    notes: [
      'Add CUSTOM_ELEMENTS_SCHEMA and bind the options with [props] so callbacks reach the custom element.',
      'In an app that renders on the server, import the editor in the browser, for example when the customer opens it.',
    ],
  },
  electron: {
    id: 'electron',
    label: 'Electron',
    route: 'custom-element',
    detect: 'package.json depends on "electron".',
    notes: [
      'Serve the page from http://localhost, not from file:// or a custom scheme such as app://. Those have no host name, so the licence check fails and the editor shows "License Validation Failed".',
    ],
  },
  rails: {
    id: 'rails',
    label: 'Rails (Hotwire, custom element)',
    route: 'custom-element',
    detect: 'A Gemfile that lists "rails".',
    notes: [
      'Turbo replaces parts of the page. Mount and unmount the editor in a Stimulus controller, or keep it in a permanent element, as the guide shows.',
    ],
  },
  laravel: {
    id: 'laravel',
    label: 'Laravel (Blade, Livewire, custom element)',
    route: 'custom-element',
    detect: 'composer.json that requires "laravel/framework".',
    notes: [
      'Livewire morphs the page. Keep the editor inside an element marked wire:ignore, and dispose it when Livewire removes the component, as the guide shows.',
    ],
  },
  blazor: {
    id: 'blazor',
    label: 'Blazor (custom element)',
    route: 'custom-element',
    detect: 'A .csproj for ASP.NET Core with .razor components.',
    notes: [
      'The editor runs in the browser. In interactive components, start it from a JavaScript module through JavaScript interop in OnAfterRenderAsync, and release it in DisposeAsync, as the guide shows.',
    ],
  },
};

export interface EditorPackage {
  name: string;
  editors: DocsEditor[];
  reactImport: string;
  components: string[];
  mountFunctions: string[];
  tags: string[];
}

/**
 * One package per choice. The single-editor packages are smaller and register only
 * their own tag. The docs examples use the universal package; the setup guide
 * rewrites the package name in its code, and a test checks every imported name
 * against that package's published types.
 */
export const EDITOR_PACKAGES: Record<EditorChoice, EditorPackage> = {
  image: {
    name: '@layermetry/image-editor',
    editors: ['image'],
    reactImport: '@layermetry/image-editor/react',
    components: ['ImageEditor'],
    mountFunctions: ['mountImageEditor'],
    tags: ['media-editor-image'],
  },
  video: {
    name: '@layermetry/video-editor',
    editors: ['video'],
    reactImport: '@layermetry/video-editor/react',
    components: ['VideoEditor'],
    mountFunctions: ['mountVideoEditor'],
    tags: ['media-editor-video'],
  },
  both: {
    name: '@layermetry/media-editor',
    editors: ['image', 'video'],
    reactImport: '@layermetry/media-editor/react',
    components: ['ImageEditor', 'VideoEditor'],
    mountFunctions: ['mountImageEditor', 'mountVideoEditor'],
    tags: ['media-editor-image', 'media-editor-video'],
  },
};

/** The package name the docs pages use in all of their examples. */
export const DOCS_EXAMPLE_PACKAGE = '@layermetry/media-editor';

/** The three editor packages. An app installs exactly one of them. */
export const PACKAGE_NAMES = ['@layermetry/media-editor', '@layermetry/video-editor', '@layermetry/image-editor'] as const;
export type PackageName = (typeof PACKAGE_NAMES)[number];

/**
 * The package a guide uses when the app has none yet: the universal package, with both
 * editors. It is the package of the docs, the quickstarts and the starters, so every
 * place a developer meets gives the same install command. The single-editor packages
 * stay available as a choice (a smaller download when the app needs only one editor).
 */
export const DEFAULT_PACKAGE: PackageName = '@layermetry/media-editor';

/**
 * What one package offers for one editor choice. The universal package used for one
 * editor shows only that editor's component, tag and mount function, so a video guide
 * never mounts the image editor. Returns null when the package does not hold the
 * editor (for example @layermetry/image-editor for the video editor).
 */
export function editorPackage(editor: EditorChoice, packageName: PackageName = DEFAULT_PACKAGE): EditorPackage | null {
  if (packageName === '@layermetry/media-editor') {
    const all = EDITOR_PACKAGES.both;
    if (editor === 'both') return all;
    const i = all.editors.indexOf(editor);
    return {
      name: all.name,
      editors: [editor],
      reactImport: all.reactImport,
      components: [all.components[i]],
      mountFunctions: [all.mountFunctions[i]],
      tags: [all.tags[i]],
    };
  }
  if (editor === 'both') return null;
  const single = EDITOR_PACKAGES[editor];
  return single.name === packageName ? single : null;
}

/** Frameworks whose apps are usually built with Vite, which needs a recent Node.js. */
export const VITE_FRAMEWORKS: readonly Framework[] = ['react-19', 'react-18', 'vue', 'svelte'];

export interface Addon {
  name: string;
  summary: string;
  editors: DocsEditor[];
  docs: string;
}

export const ADDONS: Addon[] = [
  {
    name: '@layermetry/print-export',
    summary:
      'Commercial print PDF for the image editor: physical page sizes, searchable text, CMYK output, bleed and trim marks.',
    editors: ['image'],
    docs: `${DOCS_SITE}/image/print`,
  },
  {
    name: '@layermetry/localisation',
    summary:
      'Interface languages for both editors: French, German, Spanish and Japanese. English is built in. Needs editor 1.3.0 or later.',
    editors: ['image', 'video'],
    docs: 'https://www.npmjs.com/package/@layermetry/localisation',
  },
];

export interface Starter {
  name: string;
  editor: DocsEditor;
  frameworks: Framework[];
  /** The folder the starter creates when no folder is given. */
  defaultFolder: string;
  /** The .env variable the starter reads the licence key from. */
  envName: string;
  devUrl: string;
}

// Each starter creates a NEW app in an empty folder. The values come from the
// "starter" field of each published package.json.
export const STARTERS: Starter[] = [
  {
    name: '@layermetry/react-video-editor-starter',
    editor: 'video',
    frameworks: ['react-19', 'react-18'],
    defaultFolder: 'my-video-editor',
    envName: 'VITE_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:5173',
  },
  {
    name: '@layermetry/react-image-editor-starter',
    editor: 'image',
    frameworks: ['react-19', 'react-18'],
    defaultFolder: 'my-image-editor',
    envName: 'VITE_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:5173',
  },
  {
    name: '@layermetry/nextjs-image-editor-starter',
    editor: 'image',
    frameworks: ['nextjs'],
    defaultFolder: 'my-image-editor',
    envName: 'NEXT_PUBLIC_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:3000',
  },
  {
    name: '@layermetry/vue-image-editor-starter',
    editor: 'image',
    frameworks: ['vue'],
    defaultFolder: 'my-image-editor',
    envName: 'VITE_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:5173',
  },
  {
    name: '@layermetry/svelte-image-editor-starter',
    editor: 'image',
    frameworks: ['svelte'],
    defaultFolder: 'my-image-editor',
    envName: 'VITE_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:5173',
  },
  {
    name: '@layermetry/javascript-image-editor-starter',
    editor: 'image',
    frameworks: ['javascript'],
    defaultFolder: 'my-image-editor',
    envName: 'VITE_LAYERMETRY_LICENSE_KEY',
    devUrl: 'http://localhost:5173',
  },
];

export function startersFor(framework: Framework, editor: EditorChoice): Starter[] {
  const editors: DocsEditor[] = editor === 'both' ? ['video', 'image'] : [editor];
  return STARTERS.filter((s) => s.frameworks.includes(framework) && editors.includes(s.editor));
}

export function frameworkDocsPath(editor: DocsEditor, framework: Framework): string {
  return `${editor}/frameworks/${framework === 'angular' ? 'javascript' : framework}`;
}

export function frameworkDocsUrl(editor: DocsEditor, framework: Framework): string {
  const url = docsUrl(frameworkDocsPath(editor, framework));
  return framework === 'angular' ? `${url}#angular` : url;
}

export function docsUrl(path: string): string {
  return `${DOCS_SITE}/${path}`;
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

export const FEATURES = [
  'theming',
  'custom-actions',
  'ai-endpoint',
  'asset-storage',
  'templates',
  'export',
  'captions',
  'headless',
  'agent-tools',
  'localisation',
  'print-export',
  'saving-and-loading',
  'events',
  'ui-customization',
  'stock-media',
  'item-locking',
  'license-keys',
  'layout',
  'context-menu',
  'mini-hud',
  'editor-settings',
  'launch-checklist',
  'ai-assistant',
  'upgrade',
] as const;
export type Feature = (typeof FEATURES)[number];

export interface FeatureInfo {
  id: Feature;
  title: string;
  summary: string;
  /** Editors the feature exists in. */
  editors: DocsEditor[];
  /**
   * Heading paths inside a framework page, for code written for that framework.
   * Each path is a list of nested headings, for example ["Configuration", "Theming"].
   */
  frameworkSections: string[][];
  /** Standalone pages, written for React, used when no framework is given. "{e}" is the editor. */
  pages: string[];
  /** README of an add-on package, used when the docs site has no page for the feature. */
  readme?: string;
  /** Extra facts the assistant must know, written by us from the docs and the types. */
  facts?: string[];
  /** Heading paths that get space before the ordinary page sections. */
  mustInclude?: string[][];
  /** Public reference links for facts that do not yet have a standalone guide page. */
  references?: string[];
}

/** Published launch checklist defaults. Add only the origins your app actually uses. */
export const LAUNCH_CSP = [
  "default-src 'self'",
  "script-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' data: blob: https://api.layermetry.com",
  "worker-src 'self' blob:",
].join('; ');

export const FEATURE_INFO: Record<Feature, FeatureInfo> = {
  theming: {
    id: 'theming',
    title: 'Theming and brand colours',
    summary: 'Brand colours by role name, fonts, corner rounding, light and dark mode, and a logo.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Theming']],
    pages: ['{e}/configuration/theming'],
    facts: [
      'The theme changes only the editor\'s own panels and buttons. It never changes the design on the canvas.',
      'A custom theme has no light and dark pair, so it hides the light and dark switch and overrides darkMode while it is set.',
      'The video editor starts dark in its compact layout unless the host passes darkMode. The image editor defaults to light. Both display the logo at 24 px in compact layout and 32 px in regular layout.',
    ],
  },
  'custom-actions': {
    id: 'custom-actions',
    title: 'Custom actions (your own buttons)',
    summary: 'Add your own buttons to the selection controls and the right-click menu, and receive the click.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'UI customization', 'Custom actions']],
    pages: ['{e}/reference/custom-actions'],
  },
  'ai-endpoint': {
    id: 'ai-endpoint',
    title: 'AI endpoint on your own server',
    summary: 'Connect the AI features to a route on your server, which holds the AI vendor key.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Custom AI endpoint']],
    pages: ['{e}/configuration/custom-ai-endpoint'],
    mustInclude: [['Request format'], ['Response format']],
    facts: [
      "The setting is ai={{ endpointUrl: '/api/ai' }}. Each feature can be turned on or off inside it, for example ai={{ endpointUrl: '/api/ai', image: true, imageEdit: false }}.",
      'The old names proxyUrl and aiProxyUrl are not read any more. With them, AI stays switched off and no request is sent.',
      'Keep the AI vendor key (OpenAI and others) on your server. Never put it in browser code or in a VITE_ or NEXT_PUBLIC_ variable, because those are copied into the page.',
      'Choose exactly one transport: endpointUrl or requestFn. ai.hosted is coming soon and needs an enterprise licence.',
      'Requests to ai.endpointUrl do not carry the editor licence key. The built-in video assistant sends the licence key to its separate chat service at POST {mediaApiUrl}/video-editor-chat.',
      'A relative address such as /api/ai is on the same origin, so it needs no CORS headers. Another origin must answer with Access-Control-Allow-Origin.',
    ],
  },
  'asset-storage': {
    id: 'asset-storage',
    title: 'Asset storage (uploads)',
    summary: 'Store the files users upload, generated media and recordings on your own storage.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Asset storage']],
    pages: ['{e}/configuration/asset-storage'],
    facts: ['Pass onUploadAsset to save a video design that contains a video or sound file. Without that upload callback the design cannot be saved.'],
  },
  templates: {
    id: 'templates',
    title: 'Templates',
    summary: 'Open the editor with a ready-made design, and offer templates to choose from.',
    editors: ['image', 'video'],
    frameworkSections: [['Styling and export', 'Templates']],
    pages: ['{e}/templates', '{e}/reference/text-templates'],
  },
  export: {
    id: 'export',
    title: 'Export',
    summary: 'Receive the finished file in onExport, formats, sizes and progress events.',
    editors: ['image', 'video'],
    frameworkSections: [['Handling the export'], ['Styling and export', 'Export']],
    pages: ['{e}/export'],
    mustInclude: [['Handling the export'], ['Configuration']],
    facts: [
      'Save & Exit calls onClose without waiting for your upload. Keep the upload in the host so it survives closing the editor. Video can finish rendering after onClose and deliver the file through onExport later.',
      'Starting with video SDK 1.4.0, use downloadOnExport={false} in an app WebView to avoid the browser download replacing the editor. Handle the file with onExport. The option does not exist in 1.3.',
      'The host receives the file and may name it when storing it. The export panel has no public props for choosing which formats appear or setting the default format, size, quality or filename.',
    ],
  },
  captions: {
    id: 'captions',
    title: 'Captions',
    summary: 'Captions from speech, or imported from SRT or VTT files, and exported as subtitles.',
    editors: ['video'],
    frameworkSections: [['Content', 'Captions']],
    pages: ['video/captions', 'video/subtitles'],
  },
  headless: {
    id: 'headless',
    title: 'Headless mode (video)',
    summary: 'Change a video design from code, and read media files and make thumbnails without the editor.',
    editors: ['video'],
    frameworkSections: [['Programmatic editing'], ['Media utilities']],
    pages: ['video/headless', 'video/headless/editor-api', 'video/headless/media-utilities'],
    facts: [
      'The standalone Headless Runtime is marked "Coming soon" in the docs; its interface is not final. The Editor API on a mounted video editor is available now.',
    ],
  },
  'agent-tools': {
    id: 'agent-tools',
    title: 'Agent tool API (video)',
    summary:
      'Let your own AI agent edit the video: the Editor API handle with execute, list, toolContracts and executeTool, and the custom chat UI.',
    editors: ['video'],
    frameworkSections: [['Programmatic editing', 'Editor API'], ['AI assistant', 'Custom chat UI']],
    pages: ['video/headless/editor-api', 'video/assistant/custom-chat-ui', 'video/reference/editor-actions'],
    facts: [
      'Get the handle from onChatEvent: the first event has type "ready" and carries api. With the custom element, listen to the "chatevent" DOM event.',
      'api.toolContracts lists the actions in the format a chat service reads, and api.executeTool runs one action for runChatTurn.',
      'createHeadlessChatRuntime is exported by @layermetry/video-editor and @layermetry/media-editor (see get_types("createHeadlessChatRuntime") and get_types("HeadlessChatRuntimeOptions")). The docs mark the standalone Headless Runtime as coming soon, with an interface that is not final, so prefer the Editor API of a mounted editor today.',
      'Actions that change items need scopeReason: "explicit". Check result.ok before you report success.',
    ],
  },
  localisation: {
    id: 'localisation',
    title: 'Localisation (interface languages)',
    summary: 'French, German, Spanish and Japanese for the editor interface, through @layermetry/localisation.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: [],
    readme: 'localisation',
    facts: ['When using @layermetry/localisation 1.0.0 with SDK 1.4.0, interface text added in 1.4.0 appears in English until the language packs carry those messages.'],
  },
  'print-export': {
    id: 'print-export',
    title: 'Commercial print PDF (image)',
    summary: 'Physical page sizes, searchable text, CMYK output, bleed and trim marks, through @layermetry/print-export.',
    editors: ['image'],
    frameworkSections: [],
    pages: ['image/print'],
  },
  'saving-and-loading': {
    id: 'saving-and-loading',
    title: 'Saving and loading designs',
    summary: 'Save the design as JSON, load it again, and keep drafts.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Saving and loading']],
    pages: ['{e}/configuration/saving-and-loading'],
  },
  events: {
    id: 'events',
    title: 'Events',
    summary: 'Every callback and DOM event: save, export, close and errors.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Events']],
    pages: ['{e}/configuration/events', '{e}/reference/events'],
  },
  'ui-customization': {
    id: 'ui-customization',
    title: 'UI customization',
    summary: 'Hide, reorder and rename panels, toolbar buttons and controls.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'UI customization']],
    pages: ['{e}/configuration/ui-customization', '{e}/reference/control-customization'],
    mustInclude: [['Panels'], ['Toolbar buttons']],
  },
  'stock-media': {
    id: 'stock-media',
    title: 'Stock media',
    summary: 'Pexels, Unsplash, Freesound and GIPHY inside the editor.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Stock media']],
    pages: ['{e}/configuration/stock-media'],
    facts: [
      'In production, give each service an endpointUrl on your own server. Your server adds the provider key and calls the provider. The docs say: "Use a proxy or a function in production."',
      'Never put a provider key (Pexels, Unsplash, Freesound, GIPHY) in browser code. An apiKey in the page is visible to anyone who opens it; use apiKey only while you develop.',
    ],
  },
  'item-locking': {
    id: 'item-locking',
    title: 'Item locking',
    summary: 'Lock parts of a design so that users can change only what you allow.',
    editors: ['image', 'video'],
    frameworkSections: [['Configuration', 'Item locking']],
    pages: [],
  },
  'license-keys': {
    id: 'license-keys',
    title: 'Licence keys',
    summary: 'Get a key, use it locally and in production, and handle expiry.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: ['{e}/license-keys', '{e}/production/license-validation'],
  },
  layout: {
    id: 'layout',
    title: 'Layout and sizing',
    summary: 'Size the editor container and check the compact phone layout and full-screen behavior.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: ['{e}/configuration/layout'],
    facts: [
      'The width of the editor container sets the layout. Video switches to compact below 768 px and image below 960 px. There is no prop that forces a layout at another width.',
      'Give the container a real height, such as 80vh. The video compact layout starts dark unless you pass darkMode. The image editor defaults to its light palette.',
      'To make the whole editor full screen, request browser fullscreen on its container after a user gesture. Video also has a separate full-screen timeline player, controlled by ui.features["player.fullscreen"].',
    ],
  },
  'context-menu': {
    id: 'context-menu',
    title: 'Right-click menu',
    summary: 'Change built-in menu entries and add actions from your app.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: ['{e}/reference/control-customization', '{e}/configuration/ui-customization', '{e}/reference/custom-actions'],
    mustInclude: [['Control ids'], ['Default lists']],
    facts: [
      'Use ui.generative.contextMenu with hidden, order and labels to hide, reorder or rename entries. Set it to false to return to the browser menu.',
      'Common entry IDs include duplicate, copy, paste, delete, selectAll, copyStyle and pasteStyle. Use the lists below for your editor and selection. Video also has clip actions such as split and generateCaptions.',
      'To add your own entries, pass customActions with placements: ["contextMenu"]. ui.customActions.shown.regular.menu controls how many custom entries appear before More, with a default of 5 and a maximum of 10.',
      'Control IDs are plain strings. A typo gives a console warning. Hiding a menu item leaves the action and its shortcuts available. Custom actions can also appear in selection controls. The host cannot add them to the tool rail or top bar.',
    ],
  },
  'mini-hud': {
    id: 'mini-hud',
    title: 'Mini HUD customization',
    summary: 'Choose the actions shown next to a selected item in the compact video editor.',
    editors: ['video'],
    frameworkSections: [],
    pages: ['video/configuration/ui-customization'],
    mustInclude: [['Toolbar buttons']],
    facts: [
      'Use itemActions for each kind of item. replace sets the list, add adds actions, remove drops them, and false hides the mini HUD. The bottom selection bar is still available.',
      'Defaults start with bringForward and sendBackward. Video and image add crop and opacity. GIF and sticker add opacity. Text adds textColor, fontSize and textAlign. Shape adds fill and stroke. Label adds editText and textColor. Subtitle adds subtitleStyle.',
      'The mini HUD shows four actions before its More button. The public MiniHud types can be imported starting in SDK 1.4.0. In 1.3, pass the itemActions object without importing the MiniHud types by name.',
      'The image editor has a mini HUD. It has no itemActions setting to customize its list.',
    ],
  },
  'editor-settings': {
    id: 'editor-settings',
    title: 'Editor settings and starting design',
    summary: 'Apply Studio settings, initialize user preferences and open a starting design.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: ['{e}/reference/editor-settings', '{e}/configuration/saving-and-loading'],
    mustInclude: [['Settings file'], ['Apply settings']],
    facts: [
      'Export the JSON settings file from Customization Studio and pass its settings as editor props. Its theme, logo and UI choices carry over to each editor that supports those settings.',
      'The video editor accepts preferences and reports changes through onPreferenceChange. Preferences are a Record<string, unknown>. Check the installed SDK for supported keys. The image editor has no preferences prop.',
      'The starting design is separate from the Studio settings. Pass defaultTemplate to open a design in either editor. Pass defaultVideo to start the video editor with a File.',
    ],
  },
  'launch-checklist': {
    id: 'launch-checklist',
    title: 'Launch checklist',
    summary: 'Check the production licence, HTTPS, browser permissions, uploads and exits before launch.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: ['{e}/production/launch-checklist'],
    mustInclude: [['Checklist', 'Content Security Policy']],
    facts: [
      'Use HTTPS outside localhost. A production licence is bound to its domain and subdomains. Verify the licence request reaches https://api.layermetry.com or the apiUrl you configured.',
      'Handle every exit in the host. onClose hides or removes the editor, onExport stores the delivered file, and onSaveTemplate stores the design. Check Save & Exit and finish any upload after the editor closes.',
      'Keep provider keys on the server. Pass onUploadAsset to persist uploaded media, then reopen a saved design to check it.',
      `Start with this Content Security Policy and test it in your app: \`${LAUNCH_CSP}\`. Add the actual origins for your own licence, uploads, assets and AI services where used.`,
    ],
  },
  'ai-assistant': {
    id: 'ai-assistant',
    title: 'Built-in video assistant and custom chat',
    summary: 'Configure the video chat service, hide the assistant or build a custom chat window.',
    editors: ['video'],
    frameworkSections: [],
    pages: ['video/assistant', 'video/assistant/custom-chat-ui'],
    mustInclude: [['Enabling the assistant'], ['Sending messages']],
    facts: [
      'The built-in video assistant sends POST {mediaApiUrl}/video-editor-chat with the editor licence key. ai.endpointUrl serves separate AI operations such as generation and does not configure the chat service.',
      'To hide the built-in assistant, set ui.features["ai.chat"] to false. A custom chat window can use runChatTurn with its own endpoint and the toolContracts and executeTool from the editor API.',
      'The streaming contract for the built-in /video-editor-chat service is not documented publicly yet. The custom chat UI docs describe how to use runChatTurn with a compatible endpoint.',
    ],
  },
  upgrade: {
    id: 'upgrade',
    title: 'Upgrade from 1.3 to 1.4',
    summary: 'SDK 1.4.0 is published. Use this summary of the 1.4.0 changelog to plan the upgrade from 1.3.',
    editors: ['image', 'video'],
    frameworkSections: [],
    pages: [],
    references: ['{e}/changelog', 'video/reference/options', 'video/export'],
    facts: [
      'The 1.4.0 changelog lists no public API removals. Before switching versions, check your installed package and the published version shown by get_types.',
      'Video tries WebGL2 painting first and falls back to the 2D canvas when graphics acceleration is unavailable. gpuRendering can turn off GPU painting, ui.preview selects the preview path, and onPreviewFallback reports when the preview falls back.',
      'Video WebView hosts can set downloadOnExport={false} and receive the file with onExport. keepScreenAwakeDuringExport controls the screen wake lock, and onExportWakeLock reports its state.',
      'For video effects, depthMapService supplies the depth map used for photo parallax. onMaskedEdit is the host callback for an AI edit from a marked area.',
      'Video preview sound in Safari and every iPhone browser: clips without sound settings play the video element\'s own sound; clips with sound settings (clip level, fades, effects, normalisation, or a master level other than 100 %) are decoded and timed to the picture. Clips longer than 10 minutes, more than 10 minutes of decoded sound, and formats Safari cannot decode (for example AC-3) show a notice and play without their settings in the preview; the export still applies them. Other browsers are unchanged.',
      'Behaviour change in every browser: Unmute now returns to the master volume the person set, instead of always 200 %. A sound clip added with audioAddFromUrl now keeps its level and fade.',
      'Known 1.4.0 preview issues in Safari and iPhone, from the changelog: about the first 80 ms of decoded sound is not heard after Play, resume or seek; a change or selection during playback freezes picture and sound for about 0.2 to 0.6 s. Exports are not affected.',
      'After installing the published update, check preview and export on the browsers you support, mobile layout, Save & Exit, and any 2D fallbacks you rely on. The reference pages may lag these additions.',
    ],
  },
};

export const LICENSE_FACTS = [
  'The editor does not start without a licence key. It shows "License Validation Failed" and one sentence with the reason.',
  'Create a key at https://app.layermetry.com/licenses (sign up free at https://app.layermetry.com/signup). How keys work: https://layermetry.com/docs/video/license-keys',
  'A development key works only on your own computer: localhost, 127.0.0.1, ::1, 0.0.0.0, and names ending in .local or .localhost, on any port. A production key works on its domain and its subdomains.',
  'The key is visible to anyone who opens the page. That is expected, because a production key works only on its own domain. It is still best kept in an environment variable, so it can differ between development and production.',
];
