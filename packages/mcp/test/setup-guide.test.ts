import { describe, expect, it } from 'vitest';
import { DEFAULT_PACKAGE, EDITORS, EDITOR_PACKAGES, FRAMEWORKS, FRAMEWORK_INFO, VITE_FRAMEWORKS, editorPackage } from '../src/catalog.js';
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
        const pkg = editorPackage(editor)!;

        // The default package (both editors), and every numbered step.
        expect(pkg.name).toBe(DEFAULT_PACKAGE);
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
        expect(text.length).toBeLessThan(34 * 1024);
        // The AI wiring uses the current option name.
        expect(text).toContain('endpointUrl');

        // Code blocks name only the chosen package, and every imported name exists in
        // its published types. This is what makes the package-name rewrite safe.
        const code = codeBlocks(text).map((b) => b.code).join('\n');
        if (editor !== 'both') {
          // The universal package mounts only the chosen editor.
          const otherTag = editor === 'image' ? 'media-editor-video' : 'media-editor-image';
          expect(code).not.toContain(`<${otherTag}`);
        }
        const uses = layermetryImports(text);
        expect(missingExports(uses)).toEqual([]);
      });
    }
  }

  it('a single-editor package, when asked for, replaces the default everywhere in the code', async () => {
    for (const editor of ['video', 'image'] as const) {
      const single = EDITOR_PACKAGES[editor];
      const guide = await buildSetupGuide(store, 'react-19', editor, single.name as '@layermetry/video-editor' | '@layermetry/image-editor');
      expect(guide.refused).toBeFalsy();
      expect(guide.text).toContain(`npm install ${single.name}`);
      expect(guide.text).toContain('This guide uses the package you chose');
      const code = codeBlocks(guide.text).map((b) => b.code).join('\n');
      expect(code).not.toContain('@layermetry/media-editor');
      expect(missingExports(layermetryImports(guide.text))).toEqual([]);
    }
  });

  it('a package that does not hold the editor is refused with the way out', async () => {
    const wrong = await buildSetupGuide(store, 'react-19', 'video', '@layermetry/image-editor');
    expect(wrong.refused).toBe(true);
    expect(wrong.text).toContain('holds only the image editor');
    expect(wrong.text).toContain(DEFAULT_PACKAGE);
    const both = await buildSetupGuide(store, 'vue', 'both', '@layermetry/video-editor');
    expect(both.refused).toBe(true);
  });

  it('every guide explains the package choice and says to keep a package that is already installed', async () => {
    const guide = await buildSetupGuide(store, 'react-19', 'video');
    expect(guide.text).toContain('Which package:');
    expect(guide.text).toContain('@layermetry/video-editor or @layermetry/image-editor');
    expect(guide.text).toContain('If it already lists one of these three packages, keep that package');
    expect(guide.text).toContain('with only the video editor mounted');
  });

  it('Vite stacks get the Node.js version note, other stacks do not', async () => {
    for (const framework of FRAMEWORKS) {
      const guide = await buildSetupGuide(store, framework, 'video');
      expect(guide.text.includes('Cannot find native binding')).toBe(VITE_FRAMEWORKS.includes(framework));
    }
  });

  it('shows how to load the editor only when it opens, except where the guide already does', async () => {
    const react = await buildSetupGuide(store, 'react-19', 'video');
    expect(react.text).toContain('### Load the editor only when it opens');
    expect(react.text).toContain("import('@layermetry/media-editor/react').then((mod) => ({ default: mod.VideoEditor }))");
    const js = await buildSetupGuide(store, 'javascript', 'image');
    expect(js.text).toContain("const { mountImageEditor } = await import('@layermetry/media-editor');");
    for (const framework of ['nextjs', 'angular'] as const) {
      const guide = await buildSetupGuide(store, framework, 'video');
      expect(guide.text).not.toContain('### Load the editor only when it opens');
    }
  });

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

  it('the guide offers to create .env.local where the key comes from an environment variable', async () => {
    const names = {
      'react-19': 'VITE_LAYERMETRY_LICENSE_KEY',
      'react-18': 'VITE_LAYERMETRY_LICENSE_KEY',
      vue: 'VITE_LAYERMETRY_LICENSE_KEY',
      svelte: 'VITE_LAYERMETRY_LICENSE_KEY',
      nextjs: 'NEXT_PUBLIC_LAYERMETRY_LICENSE_KEY',
    } as const;
    for (const [framework, name] of Object.entries(names) as [keyof typeof names, string][]) {
      for (const editor of EDITORS) {
        const { text } = await buildSetupGuide(store, framework, editor);
        expect(text).toContain('Shall I create `.env.local`');
        expect(text).toContain(`holding only the line \`${name}=\``);
        // A file that is already there may hold other secrets.
        expect(text).toContain('do not read it or replace it');
        // Last in the guide: an instruction in the middle was forgotten.
        const last = text.slice(text.lastIndexOf('\n## '));
        expect(last).toContain('## 11. Finish');
        expect(last).toContain('Shall I create `.env.local`');
        expect(text).toContain('do not ask for the key in the chat');
      }
    }
  });

  it('a framework without a key variable gets no .env.local offer', async () => {
    for (const framework of ['angular', 'rails', 'laravel', 'blazor'] as const) {
      const { text } = await buildSetupGuide(store, framework, 'video');
      expect(text).not.toContain('.env.local');
      expect(text).toContain('which file and line to put the key in');
    }
  });

  it('every guide adds the Layermetry sticker collection, and keeps the built-in stickers', async () => {
    for (const framework of FRAMEWORKS) {
      for (const editor of EDITORS) {
        const { text } = await buildSetupGuide(store, framework, editor);
        expect(text).toContain('### Add the Layermetry sticker collection');
        expect(text).toContain('https://layermetry.com/packs/v1/stickers/catalogue.json');
        expect(text).toContain('builtInStickers()');
      }
    }
  });

  it('the sticker step names the package the guide uses', async () => {
    const { text } = await buildSetupGuide(store, 'react-19', 'image', '@layermetry/image-editor');
    const step = text.slice(text.indexOf('### Add the Layermetry sticker collection'), text.indexOf('## 5. Give'));
    expect(step).toContain("import('@layermetry/image-editor/react')");
    expect(step).not.toContain('@layermetry/media-editor');
    expect(step).toContain('const ImageEditor = lazy(');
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
