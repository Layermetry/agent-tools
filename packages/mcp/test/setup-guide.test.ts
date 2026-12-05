import { describe, expect, it } from 'vitest';
import { EDITORS, EDITOR_PACKAGES, FRAMEWORKS, FRAMEWORK_INFO } from '../src/catalog.js';
import { DocsStore } from '../src/docs-store.js';
import { codeBlocks } from '../src/markdown.js';
import { buildSetupGuide } from '../src/setup-guide.js';
import { docsSiteFetch } from './docs-site.js';
import { layermetryImports, missingExports } from './helpers.js';

const store = new DocsStore({ fetch: docsSiteFetch().fn });

describe('get_setup_guide content, for every framework and editor', () => {
  for (const framework of FRAMEWORKS) {
    for (const editor of EDITORS) {
      it(`${framework} + ${editor}`, async () => {
        const guide = await buildSetupGuide(store, framework, editor);
        const text = guide.text;
        const pkg = EDITOR_PACKAGES[editor];

        // The chosen package, and every numbered step.
        expect(text).toContain(`npm install ${pkg.name}`);
        for (const step of ['## 1.', '## 2.', '## 3. Licence key', '## 4. Mount the editor', '## 5.', '## 6.', '## 8.', '## 9. Known mistakes', '## 10.']) {
          expect(text).toContain(step);
        }
        // Real mount code for this stack.
        if (FRAMEWORK_INFO[framework].route === 'react-component') {
          for (const component of pkg.components) expect(text).toContain(component);
        } else {
          expect(pkg.tags.some((tag) => text.includes(tag)) || pkg.mountFunctions.some((fn) => text.includes(fn))).toBe(true);
        }
        // A focused answer, far below the 450 KB framework page.
        expect(text.length).toBeLessThan(32 * 1024);
        // The AI wiring uses the current option name.
        expect(text).toContain('endpointUrl');

        // Code blocks name only the chosen package, and every imported name exists in
        // its published types. This is what makes the package-name rewrite safe.
        const code = codeBlocks(text).map((b) => b.code).join('\n');
        if (editor !== 'both') {
          expect(code).not.toContain('@layermetry/media-editor');
          const otherTag = editor === 'image' ? 'media-editor-video' : 'media-editor-image';
          expect(code).not.toContain(`<${otherTag}`);
        }
        const uses = layermetryImports(text);
        expect(missingExports(uses)).toEqual([]);
      });
    }
  }

  it('the import check can fail: it catches a name the package does not export', () => {
    // Without this, a check that never finds anything would look like a pass.
    const fake = "```tsx\nimport { VideoEditor } from '@layermetry/image-editor/react';\n```";
    expect(missingExports(layermetryImports(fake))).toEqual([{ specifier: '@layermetry/image-editor/react', name: 'VideoEditor' }]);
  });

  it('the import check reads the dynamic import that Next.js uses', () => {
    const nextCode = "```tsx\nconst E = dynamic(() => import('@layermetry/image-editor/react').then((mod) => mod.ImageEditor), { ssr: false });\n```";
    expect(layermetryImports(nextCode)).toEqual([{ specifier: '@layermetry/image-editor/react', name: 'ImageEditor' }]);
  });

  it('Next.js guides keep the server-rendering rules', async () => {
    for (const editor of EDITORS) {
      const { text } = await buildSetupGuide(store, 'nextjs', editor);
      expect(text).toContain("'use client'");
      expect(text).toContain('ssr: false');
      expect(text).toContain('next/dynamic');
      expect(text).toContain('NEXT_PUBLIC_LAYERMETRY_LICENSE_KEY');
    }
  });

  it('Vue guides keep the custom element rule', async () => {
    const { text } = await buildSetupGuide(store, 'vue', 'video');
    expect(text).toContain('isCustomElement');
    expect(text).toContain(':props.prop');
  });

  it('starters appear only where they exist', async () => {
    expect((await buildSetupGuide(store, 'react-19', 'video')).text).toContain('npx @layermetry/react-video-editor-starter');
    expect((await buildSetupGuide(store, 'nextjs', 'image')).text).toContain('npx @layermetry/nextjs-image-editor-starter');
    expect((await buildSetupGuide(store, 'nextjs', 'video')).text).toContain('There is no starter app');
    expect((await buildSetupGuide(store, 'rails', 'image')).text).toContain('There is no starter app');
  });

  it('setup code is never cut in the middle of a code block', async () => {
    for (const framework of FRAMEWORKS) {
      for (const editor of EDITORS) {
        const { text } = await buildSetupGuide(store, framework, editor);
        const fences = text.split('\n').filter((line) => /^\s*(```|~~~)/.test(line)).length;
        expect(fences % 2, `${framework} ${editor} has an open code fence`).toBe(0);
        // Usage, the stack's own sections and Launch are never cut; only example boxes fold.
        const mountStep = text.slice(text.indexOf('## 4.'), text.indexOf('## 5.'));
        expect(mountStep).not.toContain('Cut here');
      }
    }
  });
});
