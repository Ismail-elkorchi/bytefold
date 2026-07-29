import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const PACKAGE_JSON = new URL('../package.json', import.meta.url);
const SNAPSHOT = new URL('../test/fixtures/export-surface.json', import.meta.url);

test('public export surface matches snapshot', async () => {
  const packageJson = JSON.parse(await readFile(PACKAGE_JSON, 'utf8')) as {
    name: string;
    exports: Record<string, unknown>;
  };
  const entrypoints = Object.keys(packageJson.exports);
  const expected = JSON.parse(await readFile(SNAPSHOT, 'utf8')) as Record<string, Record<string, string>>;

  const actual: Record<string, Record<string, string>> = {};
  for (const entrypoint of entrypoints) {
    const specifier = toSpecifier(packageJson.name, entrypoint);
    const mod = (await import(specifier)) as Record<string, unknown>;
    const keys = Object.keys(mod).sort();
    const shape: Record<string, string> = {};
    for (const key of keys) {
      shape[key] = typeof mod[key];
    }
    actual[specifier] = shape;
  }

  assert.deepEqual(actual, expected);
});

function toSpecifier(packageName: string, entrypoint: string): string {
  if (entrypoint === '.' || entrypoint === './') return packageName;
  if (entrypoint.startsWith('./')) return `${packageName}/${entrypoint.slice(2)}`;
  return entrypoint;
}
