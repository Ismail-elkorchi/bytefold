import { rm } from 'node:fs/promises';

const scope = process.argv[2] ?? 'all';
const outputsByScope = {
  library: ['../dist'],
  tests: ['../dist-test'],
  all: ['../dist', '../dist-test', '../bench/results']
};
const outputs = outputsByScope[scope];

if (!outputs) {
  throw new Error(`Unknown clean scope: ${scope}`);
}

await Promise.all(
  outputs.map((output) => rm(new URL(output, import.meta.url), { recursive: true, force: true }))
);
