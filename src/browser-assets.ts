import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Ajv, type ValidateFunction } from 'ajv';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const standalone = require('ajv/dist/standalone/index.js') as (ajv: Ajv, validate: ValidateFunction) => string;
export const yamlPackage = dirname(require.resolve('yaml/package.json'));
export const browserModules = ['projection.js', 'compare.js', 'runtime.js', 'catalog-validator.js', 'evidence-validator.js'] as const;
type BrowserModule = typeof browserModules[number];

export async function browserValidator(name: 'catalog' | 'evidence') {
  const ajv = new Ajv({ strict: false, code: { source: true, esm: true } });
  const schema = JSON.parse(await readFile(new URL(`../${name}.schema.json`, import.meta.url), 'utf8'));
  const compiled = standalone(ajv, ajv.compile(schema));
  const equalPath = require.resolve('ajv/dist/runtime/equal');
  const runtime = await Promise.all([
    ['ajv/dist/runtime/ucs2length', require.resolve('ajv/dist/runtime/ucs2length')],
    ['ajv/dist/runtime/equal', equalPath], ['fast-deep-equal', createRequire(equalPath).resolve('fast-deep-equal')],
  ].map(async ([key, path]) => `${JSON.stringify(key)}: (module, exports, require) => {\n${(await readFile(path, 'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm, '')}\n}`));
  return `const factories = {${runtime.join(',\n')}};\nconst cache = new Map();\nfunction require(name) {\n  if (!cache.has(name)) {\n    const module = { exports: {} };\n    factories[name](module, module.exports, require);\n    cache.set(name, module.exports);\n  }\n  return cache.get(name);\n}\n${compiled}`;
}

export function browserModule(name: BrowserModule) {
  if (name === 'catalog-validator.js') return browserValidator('catalog');
  if (name === 'evidence-validator.js') return browserValidator('evidence');
  if (new URL(import.meta.url).pathname.endsWith('.js')) return readFile(new URL(name, import.meta.url), 'utf8');
  return readFile(new URL(name.replace(/\.js$/, '.ts'), import.meta.url), 'utf8').then(source => ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, rewriteRelativeImportExtensions: true },
  }).outputText);
}

export function yamlBrowserAsset(path: string) {
  const member = path.match(/^\/vendor\/yaml\/((?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.js)$/)?.[1];
  return member ? join(yamlPackage, 'browser', member) : undefined;
}