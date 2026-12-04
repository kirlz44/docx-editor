#!/usr/bin/env node
/**
 * Сборка автономного дистрибутивного пакета `@armsb/docx-editor` в `.dist-pkg/`.
 *
 * Инлайнит `@docx-editor.dev/core`, `@docx-editor.dev/i18n`, `harfbuzzjs` и UI-зависимости,
 * оставляя внешними только `react` и `react-dom`. В результате пакет не требует git или
 * монорепозитория при установке в Docker по tarball URL.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import autoprefixer from 'autoprefixer';
import esbuild from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { coreCssProblems } from './core-css-assertions.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, '.dist-pkg');
const DIST_DIR = join(OUT_DIR, 'dist');
const PKG_VERSION = '2.43.0-ru.2';
const WASM_URL_EXPRESSION = 'new URL("harfbuzz.wasm",import.meta.url).href';

/** Резолвер внутренних workspace-пакетов и шима `module` для браузерного ESM-бандла. */
const workspaceAliasPlugin = {
  name: 'workspace-alias',
  setup(build) {
    build.onResolve({ filter: /^module$/ }, () => ({
      path: join(ROOT, 'packages/core/src/layout/node-module-shim.ts'),
    }));

    build.onResolve({ filter: /^@docx-editor\.dev\/i18n(\/.*)?$/ }, (args) => {
      const sub = args.path.slice('@docx-editor.dev/i18n'.length);
      if (!sub) return { path: join(ROOT, 'packages/i18n/src/index.ts') };
      return { path: join(ROOT, `packages/i18n/src${sub}.ts`) };
    });

    build.onResolve({ filter: /^@docx-editor\.dev\/core(\/.*)?$/ }, (args) => {
      const sub = args.path.slice('@docx-editor.dev/core'.length);
      if (!sub) return { path: join(ROOT, 'packages/core/src/index.ts') };
      if (sub === '/contracts/types') {
        return { path: join(ROOT, 'packages/core/src/contracts/types-barrel.ts') };
      }
      const asIndex = join(ROOT, `packages/core/src${sub}/index.ts`);
      if (existsSync(asIndex)) return { path: asIndex };
      return { path: join(ROOT, `packages/core/src${sub}.ts`) };
    });
  },
};

/** Пробрасывает URL загрузки `harfbuzz.wasm` через `resolveHarfBuzzWasmBinaryUrl`. */
const harfBuzzWasmUrlEscapeHatch = {
  name: 'harfbuzz-wasm-url-escape-hatch',
  setup(build) {
    let applied = 0;
    build.onLoad({ filter: /harfbuzzjs[/\\]dist[/\\]harfbuzz\.js$/ }, async (args) => {
      const source = await readFile(args.path, 'utf8');
      const occurrences = source.split(WASM_URL_EXPRESSION).length - 1;
      if (occurrences !== 1) {
        throw new Error(
          `Ожидалось ровно 1 вхождение \`${WASM_URL_EXPRESSION}\` в ${args.path}, найдено ${occurrences}`
        );
      }
      applied += 1;
      const resolver = JSON.stringify(
        join(ROOT, 'packages/core/src/layout/harfbuzz-wasm-binary.ts')
      );
      const contents =
        `import{resolveHarfBuzzWasmBinaryUrl as __docxResolveHarfBuzzWasmBinaryUrl}from${resolver};` +
        source.replace(
          WASM_URL_EXPRESSION,
          () => `__docxResolveHarfBuzzWasmBinaryUrl(${WASM_URL_EXPRESSION})`
        );
      return { contents, loader: 'js' };
    });
    build.onEnd(() => {
      if (applied !== 1) {
        throw new Error(
          `harfbuzz-wasm-url-escape-hatch патч применён к ${applied} файлам вместо 1`
        );
      }
    });
  },
};

/** Повторяет скоупинг `--tw-*` из `scripts/build-core-styles.mjs` внутрь `.docx-editor`. */
const scopeTailwindDefaults = {
  postcssPlugin: 'scope-tailwind-defaults',
  OnceExit(cssRoot) {
    cssRoot.walkRules((rule) => {
      if (rule.selector.includes('.docx-editor')) return;
      const nodes = rule.nodes ?? [];
      if (nodes.length === 0) return;
      const onlyTwVars = nodes.every(
        (node) => node.type === 'decl' && node.prop.startsWith('--tw-')
      );
      if (!onlyTwVars) return;
      rule.selectors = rule.selectors.map((selector) => `.docx-editor :is(${selector})`);
    });
  },
};

/** Префиксирует `@keyframes` для изоляции стилей редактора от хост-приложения. */
const prefixKeyframes = {
  postcssPlugin: 'prefix-keyframes',
  OnceExit(cssRoot) {
    const renamed = new Map();
    cssRoot.walkAtRules(/^(-\w+-)?keyframes$/, (rule) => {
      const name = rule.params.trim();
      if (name.startsWith('docx-') || name.startsWith('hf-')) return;
      const next = `docx-editor-${name}`;
      renamed.set(name, next);
      rule.params = next;
    });
    if (renamed.size === 0) return;
    cssRoot.walkDecls(/^(-\w+-)?animation(-name)?$/, (decl) => {
      decl.value = decl.value.replace(/[\w-]+/g, (token) => renamed.get(token) ?? token);
    });
  },
};

async function buildBundle() {
  const entrySource = [
    "export * from './index';",
    'export {',
    '  en,',
    '  ru,',
    '  ruMerged,',
    '  createT,',
    '  deepMerge,',
    "} from '@docx-editor.dev/i18n';",
    'export {',
    '  blankDocumentBytes,',
    '  defaultMeasurementUnit,',
    "} from '@docx-editor.dev/core/editor';",
    "export { availableFontFamilies } from '../../core/src/editor/font-catalog';",
    '',
  ].join('\n');

  await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: join(ROOT, 'packages/react/src'),
      loader: 'ts',
    },
    outfile: join(DIST_DIR, 'index.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    jsx: 'automatic',
    charset: 'utf8',
    splitting: false,
    sourcemap: false,
    minify: true,
    external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'],
    define: {
      __DOCX_HARFBUZZ_WASM_URL_SUPPORTED__: 'true',
    },
    plugins: [workspaceAliasPlugin, harfBuzzWasmUrlEscapeHatch],
  });
}

function copyWasm() {
  const hbEntry = fileURLToPath(import.meta.resolve('harfbuzzjs'));
  const wasmSrc = join(dirname(hbEntry), 'harfbuzz.wasm');
  copyFileSync(wasmSrc, join(DIST_DIR, 'harfbuzz.wasm'));
}

async function buildStyles() {
  const coreRoot = join(ROOT, 'packages/core');
  const cssPath = join(coreRoot, 'src/styles/editor.css');
  const source = readFileSync(cssPath, 'utf8');
  const input = `@tailwind base;\n${source}`;

  const compiled = await postcss([
    tailwindcss({ config: join(coreRoot, 'tailwind.dist.config.cjs') }),
    scopeTailwindDefaults,
    prefixKeyframes,
    autoprefixer(),
  ]).process(input, { from: cssPath, map: false });

  const preProblems = coreCssProblems(compiled.css);
  if (preProblems.length > 0) {
    throw new Error(`Ошибки CSS до минификации:\n${preProblems.join('\n')}`);
  }

  const minified = await esbuild.transform(compiled.css, {
    loader: 'css',
    minify: true,
    charset: 'utf8',
  });

  const postProblems = coreCssProblems(minified.code);
  if (postProblems.length > 0) {
    throw new Error(`Ошибки CSS после минификации:\n${postProblems.join('\n')}`);
  }

  writeFileSync(join(DIST_DIR, 'styles.css'), minified.code, 'utf8');
}

function writeManifestAndTypes() {
  const pkg = {
    name: '@armsb/docx-editor',
    version: PKG_VERSION,
    description: 'Локализованный (RU, A4, см) редактор DOCX для ARM-SB на базе eigenpal/docx-editor',
    license: 'Apache-2.0',
    type: 'module',
    main: './dist/index.js',
    module: './dist/index.js',
    types: './dist/index.d.ts',
    sideEffects: ['**/*.css'],
    exports: {
      '.': {
        types: './dist/index.d.ts',
        import: './dist/index.js',
      },
      './styles.css': './dist/styles.css',
    },
    files: ['dist', 'LICENSE'],
    peerDependencies: {
      react: '^18.0.0 || ^19.0.0',
      'react-dom': '^18.0.0 || ^19.0.0',
    },
  };
  writeFileSync(join(OUT_DIR, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  copyFileSync(join(ROOT, 'LICENSE'), join(OUT_DIR, 'LICENSE'));

  const dts = [
    "import type { ForwardRefExoticComponent, RefAttributes } from 'react';",
    '',
    "export type DocumentSource = Uint8Array | ArrayBuffer | 'blank';",
    "export type MeasurementUnit = 'inch' | 'cm';",
    '',
    'export interface DocxEditorRef {',
    '  load: (document: DocumentSource) => Promise<void>;',
    '  save: () => Promise<ArrayBuffer | null>;',
    '  getDocumentHandle: () => unknown;',
    '  getEditor: () => unknown;',
    '  focus: () => void;',
    '  exec: (command: string, options?: unknown) => unknown;',
    '  snapshot: (options?: unknown) => unknown;',
    '}',
    '',
    'export interface DocxEditorProps {',
    '  document?: DocumentSource;',
    '  i18n?: Record<string, unknown>;',
    '  locale?: string;',
    '  measurementUnit?: MeasurementUnit;',
    "  colorMode?: 'light' | 'dark' | 'system';",
    "  mode?: 'edit' | 'view' | 'suggesting';",
    '  title?: string;',
    '  onTitleChange?: (title: string) => void;',
    '  onSave?: () => void;',
    '  onChange?: (change: unknown) => void;',
    '  menu?: boolean | Record<string, unknown>;',
    '  chrome?: boolean;',
    '  rulers?: boolean;',
    '  outline?: boolean;',
    '  className?: string;',
    '}',
    '',
    'export declare const DocxEditor: ForwardRefExoticComponent<DocxEditorProps & RefAttributes<DocxEditorRef>>;',
    'export declare const ru: Record<string, unknown>;',
    'export declare const ruMerged: Record<string, unknown>;',
    'export declare const en: Record<string, unknown>;',
    'export declare function createT(strings: Record<string, unknown>, lang?: string): (key: string, vars?: Record<string, string | number>) => string;',
    'export declare function deepMerge(base: Record<string, unknown>, override?: Record<string, unknown>): Record<string, unknown>;',
    'export declare function blankDocumentBytes(options?: Record<string, unknown>): Uint8Array;',
    'export declare function defaultMeasurementUnit(locale?: string): MeasurementUnit;',
    'export declare function availableFontFamilies(configuration: unknown, documentFonts: readonly string[]): string[];',
    '',
  ].join('\n');
  writeFileSync(join(DIST_DIR, 'index.d.ts'), dts, 'utf8');
}

async function main() {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });
  await buildBundle();
  copyWasm();
  await buildStyles();
  writeManifestAndTypes();
  console.log(`Сборка @armsb/docx-editor v${PKG_VERSION} завершена: ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
