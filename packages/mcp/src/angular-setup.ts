import type { EditorPackage } from './catalog.js';

export function angularUsage(pkg: EditorPackage): string {
  const buttons = pkg.editors.map((editor) => `      <button (click)="open('${editor}')">Open the ${editor} editor</button>`);
  const editors = pkg.editors.map((editor) => `    @if (activeEditor() === '${editor}') {
      <media-editor-${editor}
        [props]="editorProps"
        style="position: fixed; inset: 0; z-index: 1000"
      ></media-editor-${editor}>
    }`);
  const choices = pkg.editors.map((editor) => `'${editor}'`).join(' | ');

  return [
    '### Angular component',
    '',
    'Load the package when the editor opens. This keeps the SDK out of Angular’s initial bundle and runs the import in the browser.',
    'Use your project’s licence key configuration in place of the placeholder.',
    '',
    '```ts src/app/app.ts',
    "import { Component, CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';",
    '',
    `type Editor = ${choices};`,
    '',
    '@Component({',
    "  selector: 'app-root',",
    '  schemas: [CUSTOM_ELEMENTS_SCHEMA],',
    '  template: `',
    '    @if (activeEditor() === null) {',
    ...buttons,
    '    }',
    ...editors,
    '  `,',
    '})',
    'export class App {',
    '  protected readonly activeEditor = signal<Editor | null>(null);',
    '',
    '  protected readonly editorProps = {',
    "    licenseKey: 'YOUR_LICENSE_KEY',",
    '    onExport: (file: File) => console.log(file.name, file.size),',
    '    onClose: () => this.activeEditor.set(null),',
    '  };',
    '',
    '  protected async open(editor: Editor) {',
    `    await import('${pkg.name}');`,
    '    this.activeEditor.set(editor);',
    '  }',
    '}',
    '```',
  ].join('\n');
}
