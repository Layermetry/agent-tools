// The setup guide's step that adds Layermetry's online sticker collection.
//
// The editor does not load the collection by itself (SDK 1.4.1): an app passes it in the `stickers`
// option. Without this step a new user sees only the editor's small built-in set.

import { FRAMEWORK_INFO, type EditorPackage, type Framework } from './catalog.js';

export const STICKER_CATALOGUE = 'https://layermetry.com/packs/v1/stickers/catalogue.json';

/** How this stack loads the editor with the stickers. */
function usage(framework: Framework, pkg: EditorPackage): string[] {
  if (FRAMEWORK_INFO[framework].route !== 'react-component') {
    return [
      'Pass the result as the `stickers` option before the editor opens, with the other mount options or in the custom element\'s `props`:',
      '',
      '```js',
      `const sdk = await import('${pkg.name}');`,
      'const stickers = await layermetryStickers(sdk);',
      '```',
    ];
  }
  const next = framework === 'nextjs';
  const component = pkg.components[0];
  return [
    'Use it where the editor is loaded:',
    '',
    '```tsx',
    next ? "import dynamic from 'next/dynamic';" : "import { lazy } from 'react';",
    "import type { ComponentProps } from 'react';",
    "import { layermetryStickers } from './layermetryStickers';",
    '',
    `const ${component} = ${next ? 'dynamic' : 'lazy'}(async () => {`,
    `  const sdk = await import('${pkg.reactImport}');`,
    '  const stickers = await layermetryStickers(sdk);',
    `  const WithStickers = (props: ComponentProps<typeof sdk.${component}>) => <sdk.${component} {...props} stickers={stickers} />;`,
    `  return ${next ? 'WithStickers' : '{ default: WithStickers }'};`,
    next ? '}, { ssr: false });' : '});',
    '```',
    ...(pkg.components.length > 1 ? ['', `Do the same for ${pkg.components.slice(1).map((c) => `\`${c}\``).join(' and ')}.`] : []),
  ];
}

export function stickerCollection(framework: Framework, pkg: EditorPackage): string {
  const typed = FRAMEWORK_INFO[framework].route === 'react-component';
  const file = `layermetryStickers.${typed ? 'ts' : 'js'}`;
  return [
    '### Add the Layermetry sticker collection',
    '',
    'Do this as part of the normal setup, unless the developer has their own stickers or does not want it. Without it, the sticker panel shows only a small built-in set ("Essentials").',
    '',
    `\`\`\`${typed ? 'ts' : 'js'} ${file}`,
    ...(typed ? [`type Sdk = typeof import('${pkg.reactImport}');`, ''] : []),
    `export async function layermetryStickers(${typed ? 'sdk: Sdk' : 'sdk'}) {`,
    '  // If the collection cannot be read within 3 seconds, the editor opens with its own stickers only.',
    `  const items = await fetch('${STICKER_CATALOGUE}', { signal: AbortSignal.timeout(3000) })`,
    '    .then((response) => response.json())',
    '    .then((catalogue) => catalogue.items ?? [])',
    '    .catch(() => []);',
    "  const collection = sdk.staticStickers({ id: 'layermetry-pack-v1', label: 'Layermetry collection', items });",
    '  return { sources: items.length > 0 ? [collection, sdk.builtInStickers()] : [sdk.builtInStickers()] };',
    '}',
    '```',
    '',
    ...usage(framework, pkg),
    '',
    'If the app sets a Content-Security-Policy, allow `https://layermetry.com` in `connect-src` and `img-src`.',
  ].join('\n');
}
