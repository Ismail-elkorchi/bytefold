import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectPack, validatePack } from './verify-pack.mjs';

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...options });
  if (result.status !== 0) {
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.stdout) process.stdout.write(result.stdout);
    throw new Error(`${cmd} ${args.join(' ')} failed`);
  }
  return result.stdout?.trim() ?? '';
}

const pack = inspectPack();
validatePack(pack);
const tgz = pack.filename;
if (!tgz) {
  throw new Error('npm pack did not return an artifact filename');
}
const packPath = path.resolve(tgz);
const tempDir = mkdtempSync(path.join(tmpdir(), 'bytefold-pack-'));

try {
  run('npm', ['init', '-y'], { cwd: tempDir });
  run('npm', ['install', '--silent', packPath], { cwd: tempDir });

  const smokePath = path.join(tempDir, 'smoke.mjs');
  const script = `import { readFile } from 'node:fs/promises';
import path from 'node:path';

const pkgRoot = path.join(process.cwd(), 'node_modules', '@ismail-elkorchi', 'bytefold');
const entryPath = path.join(pkgRoot, 'dist', 'runtime', 'node.js');
const source = await readFile(entryPath, 'utf8');
if (/from\\s+['\"]node:/.test(source) || /import\\s+['\"]node:/.test(source)) {
  throw new Error('default entrypoint imports node:*');
}

await import('@ismail-elkorchi/bytefold');
await import('@ismail-elkorchi/bytefold/zip');
await import('@ismail-elkorchi/bytefold/tar');
await import('@ismail-elkorchi/bytefold/compress');
`;
  writeFileSync(smokePath, script, 'utf8');
  run('node', [smokePath], { cwd: tempDir, stdio: 'inherit' });

  const fixturePath = path.join(tempDir, 'hello.txt.gz');
  copyFileSync(path.join(process.cwd(), 'test', 'fixtures', 'hello.txt.gz'), fixturePath);
  const runtimeSmokePath = path.join(tempDir, 'runtime-smoke.mjs');
  const runtimeScript = `import * as bytefold from '@ismail-elkorchi/bytefold';

const expectedExports = [
  'ArchiveError',
  'CompressionError',
  'createArchiveWriter',
  'createCompressor',
  'createDecompressor',
  'getCompressionCapabilities',
  'openArchive'
];
const actualExports = Object.keys(bytefold).sort();
if (JSON.stringify(actualExports) !== JSON.stringify(expectedExports)) {
  throw new Error(\`unexpected root exports: \${actualExports.join(', ')}\`);
}

const reader = await bytefold.openArchive('./hello.txt.gz', { format: 'gz' });
if (reader.format !== 'gz') throw new Error('runtime condition did not select local-file support');
await reader.close();

const fileUrlReader = await bytefold.openArchive(new URL('./hello.txt.gz', import.meta.url), { format: 'gz' });
if (fileUrlReader.format !== 'gz') throw new Error('runtime condition did not select file-URL support');
await fileUrlReader.close();
`;
  writeFileSync(runtimeSmokePath, runtimeScript, 'utf8');
  run('node', [runtimeSmokePath], { cwd: tempDir, stdio: 'inherit' });
  run('deno', ['run', '--allow-read', runtimeSmokePath], { cwd: tempDir, stdio: 'inherit' });
  run('bun', [runtimeSmokePath], { cwd: tempDir, stdio: 'inherit' });
} finally {
  try {
    rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
  try {
    unlinkSync(packPath);
  } catch {
    // ignore cleanup errors
  }
}
