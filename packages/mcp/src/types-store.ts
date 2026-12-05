// Looks up public TypeScript declarations in the type files of the published SDK
// packages.
//
// Why from the published files: an assistant must not guess a prop name. The
// published .d.ts files are what the developer's compiler will check against, so
// they are the final answer to "does this prop exist?".
//
// Where the files come from: scripts/fetch-sdk-types.mjs downloads the packages at
// their npm "latest" version and writes generated/sdk-types.json. The hosted server's
// image runs that script when it is built, so each deploy carries the newest
// published types. The file is never committed and never part of anything users
// install.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface PackageTypes {
  name: string;
  version: string;
  readme: string;
  /** Type files by path inside the package, for example "dist/types/embed.d.ts". */
  types: Record<string, string>;
}

export interface SdkTypesFile {
  generatedAt: string;
  packages: Record<string, PackageTypes>;
}

/** The SDK types file is missing or unreadable. The message is written for the assistant. */
export class TypesUnavailableError extends Error {
  constructor(detail: string) {
    super(`The SDK type declarations are not available on this server (${detail}). Read the types in the project's node_modules/@layermetry/<package>/dist/types folder instead, or call read_doc for the reference pages.`);
    this.name = 'TypesUnavailableError';
  }
}

export function defaultTypesFile(): string {
  return process.env.LAYERMETRY_TYPES_FILE ?? fileURLToPath(new URL('../generated/sdk-types.json', import.meta.url));
}

const loaded = new Map<string, SdkTypesFile>();

export function loadTypesFile(path = defaultTypesFile()): SdkTypesFile {
  const known = loaded.get(path);
  if (known) return known;
  let parsed: SdkTypesFile;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as SdkTypesFile;
  } catch (error) {
    // Only the kind of problem is shown, never the file path: an answer from a public
    // server must not reveal where files are kept.
    const code = (error as NodeJS.ErrnoException).code;
    throw new TypesUnavailableError(code === 'ENOENT' ? 'the types file was not built into this server' : 'the types file could not be read');
  }
  loaded.set(path, parsed);
  return parsed;
}

export const TYPE_PACKAGES = ['media-editor', 'image-editor', 'video-editor', 'print-export', 'localisation'] as const;
export type TypePackage = (typeof TYPE_PACKAGES)[number];

const DECLARATION_KINDS = 'interface|type|function|const|let|var|class|enum|namespace|abstract class';

export interface Declaration {
  name: string;
  file: string;
  exported: boolean;
  text: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Finds where a declaration ends: the closing brace of a body, or the semicolon of a one-statement declaration. */
function declarationEnd(lines: string[], start: number): number {
  let depth = 0;
  let sawBody = false;
  for (let i = start; i < lines.length; i += 1) {
    // Strings in .d.ts files can hold braces, for example '{' in a JSDoc example,
    // so quoted text and line comments are removed before counting.
    const line = lines[i].replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""').replace(/\/\/.*$/, '');
    for (const char of line) {
      if (char === '{' || char === '(' || char === '[') {
        depth += 1;
        if (char === '{') sawBody = true;
      } else if (char === '}' || char === ')' || char === ']') {
        depth -= 1;
      }
    }
    if (depth <= 0) {
      const trimmed = line.trim();
      if (trimmed.endsWith(';')) return i;
      if (sawBody && trimmed.endsWith('}')) return i;
    }
  }
  return lines.length - 1;
}

/** Includes the /** ... *\/ comment directly above a declaration, because it carries the explanation. */
function docCommentStart(lines: string[], line: number): number {
  let i = line - 1;
  if (i < 0 || !lines[i].trim().endsWith('*/')) return line;
  while (i >= 0 && !lines[i].trim().startsWith('/**')) i -= 1;
  return i >= 0 ? i : line;
}

export function findDeclarations(fileText: string, file: string, name: string): Declaration[] {
  const lines = fileText.split('\n');
  const pattern = new RegExp(`^\\s*(export\\s+)?(declare\\s+)?(?:${DECLARATION_KINDS})\\s+${escapeRegExp(name)}\\b`);
  const found: Declaration[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = pattern.exec(lines[i]);
    if (!match) continue;
    const end = declarationEnd(lines, i);
    const start = docCommentStart(lines, i);
    found.push({ name, file, exported: Boolean(match[1]), text: lines.slice(start, end + 1).join('\n') });
    i = end;
  }
  return found;
}

/** Every name a type file exports, from "export declare ..." lines and "export { ... }" lists. */
export function exportedNames(fileText: string): Set<string> {
  const names = new Set<string>();
  const direct = new RegExp(`^\\s*export\\s+(?:declare\\s+)?(?:${DECLARATION_KINDS})\\s+([A-Za-z0-9_$]+)`, 'gm');
  for (const match of fileText.matchAll(direct)) names.add(match[1]);
  for (const match of fileText.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const part of match[1].split(',')) {
      const piece = part.trim().replace(/^type\s+/, '');
      if (!piece) continue;
      const alias = /\s+as\s+([A-Za-z0-9_$]+)$/.exec(piece);
      names.add(alias ? alias[1] : piece);
    }
  }
  return names;
}

function allDeclaredNames(fileText: string): Set<string> {
  const names = new Set<string>();
  const pattern = new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:${DECLARATION_KINDS})\\s+([A-Za-z0-9_$]+)`, 'gm');
  for (const match of fileText.matchAll(pattern)) names.add(match[1]);
  return names;
}

export class TypesStore {
  constructor(private readonly typesFile?: string) {}

  package(short: TypePackage): PackageTypes {
    const pkg = loadTypesFile(this.typesFile).packages[short];
    if (!pkg) throw new TypesUnavailableError(`it has no types for @layermetry/${short}`);
    return pkg;
  }

  generatedAt(): string {
    return loadTypesFile(this.typesFile).generatedAt;
  }

  /** True when the types file can be read. */
  available(): boolean {
    try {
      loadTypesFile(this.typesFile);
      return true;
    } catch {
      return false;
    }
  }

  /** All names a package exports from any of its entry points (root, /react, ...). */
  exports(short: TypePackage): Set<string> {
    const names = new Set<string>();
    for (const text of Object.values(this.package(short).types)) {
      for (const name of exportedNames(text)) names.add(name);
    }
    return names;
  }

  /** Names exported by one entry point: "" for the package root, "react" for "/react". */
  entryExports(short: TypePackage, entry: '' | 'react'): Set<string> {
    const pkg = this.package(short);
    const file = entry === 'react' ? 'dist/types/react.d.ts' : Object.keys(pkg.types).find((f) => !f.endsWith('react.d.ts'));
    const text = file ? pkg.types[file] : undefined;
    return text ? exportedNames(text) : new Set();
  }

  lookup(short: TypePackage, name: string): { declarations: Declaration[]; related: string[]; suggestions: string[] } {
    const pkg = this.package(short);
    const declarations: Declaration[] = [];
    const seen = new Set<string>();
    for (const [file, text] of Object.entries(pkg.types)) {
      for (const declaration of findDeclarations(text, file, name)) {
        // The React entry repeats some declarations of the main entry word for word.
        if (seen.has(declaration.text)) continue;
        seen.add(declaration.text);
        declarations.push(declaration);
      }
    }
    const declared = new Set<string>();
    for (const text of Object.values(pkg.types)) for (const n of allDeclaredNames(text)) declared.add(n);

    const related = new Set<string>();
    for (const declaration of declarations) {
      for (const word of declaration.text.replace(/\/\*\*[\s\S]*?\*\//g, '').match(/\b[A-Z][A-Za-z0-9_]+\b/g) ?? []) {
        if (word !== name && declared.has(word)) related.add(word);
      }
    }

    let suggestions: string[] = [];
    if (declarations.length === 0) {
      const lower = name.toLowerCase();
      const exported = this.exports(short);
      suggestions = [...declared]
        .filter((n) => n.toLowerCase().includes(lower) || lower.includes(n.toLowerCase()))
        .sort((a, b) => Number(exported.has(b)) - Number(exported.has(a)) || a.length - b.length)
        .slice(0, 20);
    }
    return { declarations, related: [...related].sort().slice(0, 40), suggestions };
  }
}
