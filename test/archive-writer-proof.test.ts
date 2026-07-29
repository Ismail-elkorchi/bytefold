import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createArchiveWriter, openArchive } from '@ismail-elkorchi/bytefold';
import { CompressionError } from '@ismail-elkorchi/bytefold/compress';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test('createArchiveWriter supports tgz', async () => {
  await withTempDir(async (dir) => {
    const bytes = await writeArchive('tgz', [
      { name: 'hello.txt', data: encoder.encode('hello tgz') },
      { name: 'bin.dat', data: new Uint8Array([0, 1, 2, 3, 4]) }
    ]);
    const filePath = path.join(dir, 'writer.tgz');
    await writeFile(filePath, bytes);
    const payload = new Uint8Array(await readFile(filePath));
    const reader = await openArchive(payload);
    assert.equal(reader.format, 'tgz');
    const entries = await collectEntries(reader);
    assert.deepEqual(Object.keys(entries).sort(), ['bin.dat', 'hello.txt']);
    assert.equal(decoder.decode(entries['hello.txt']!), 'hello tgz');
    assert.deepEqual(Array.from(entries['bin.dat']!), [0, 1, 2, 3, 4]);
    const report = await reader.audit();
    assert.equal(report.isSafe, true);
  });
});

test('createArchiveWriter supports tar', async () => {
  await withTempDir(async (dir) => {
    const bytes = await writeTarArchive([
      { name: 'hello.txt', data: encoder.encode('hello tar') },
      { name: 'bin.dat', data: new Uint8Array([5, 6, 7]) }
    ]);
    const filePath = path.join(dir, 'writer.tar');
    await writeFile(filePath, bytes);
    const payload = new Uint8Array(await readFile(filePath));
    const reader = await openArchive(payload);
    assert.equal(reader.format, 'tar');
    const entries = await collectEntries(reader);
    assert.deepEqual(Object.keys(entries).sort(), ['bin.dat', 'hello.txt']);
    assert.equal(decoder.decode(entries['hello.txt']!), 'hello tar');
    assert.deepEqual(Array.from(entries['bin.dat']!), [5, 6, 7]);
  });
});

test('createArchiveWriter supports tar.gz alias', async () => {
  await withTempDir(async (dir) => {
    const bytes = await writeArchive('tar.gz', [
      { name: 'alpha.txt', data: encoder.encode('tar.gz writer') },
      { name: 'beta.bin', data: new Uint8Array([9, 8, 7]) }
    ]);
    const filePath = path.join(dir, 'writer.tar.gz');
    await writeFile(filePath, bytes);
    const payload = new Uint8Array(await readFile(filePath));
    const reader = await openArchive(payload);
    assert.equal(reader.format, 'tgz');
    const entries = await collectEntries(reader);
    assert.deepEqual(Object.keys(entries).sort(), ['alpha.txt', 'beta.bin']);
    assert.equal(decoder.decode(entries['alpha.txt']!), 'tar.gz writer');
    assert.deepEqual(Array.from(entries['beta.bin']!), [9, 8, 7]);
  });
});

test('archive writers reject compression tuning that does not apply to their codec', async () => {
  const writer = createArchiveWriter(
    'tgz',
    new WritableStream<Uint8Array>({ write() {} }),
    { compression: { quality: 4 } }
  );
  await assert.rejects(
    () => writer.add('data', encoder.encode('invalid tuning')),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'quality'
  );
});

type WriterFormat = 'tgz' | 'tar.gz';

async function writeArchive(
  format: WriterFormat,
  entries: Array<{ name: string; data: Uint8Array }>
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      chunks.push(chunk);
    }
  });
  const writer = createArchiveWriter(format, writable);
  for (const entry of entries) {
    await writer.add(entry.name, entry.data);
  }
  await writer.close();
  return concatChunks(chunks);
}

async function writeTarArchive(entries: Array<{ name: string; data: Uint8Array }>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      chunks.push(chunk);
    }
  });
  const writer = createArchiveWriter('tar', writable);
  for (const entry of entries) {
    await writer.add(entry.name, entry.data);
  }
  await writer.close();
  return concatChunks(chunks);
}

async function collectEntries(reader: {
  entries: () => AsyncGenerator<{ name: string; open: () => Promise<ReadableStream<Uint8Array>> }>;
}): Promise<Record<string, Uint8Array>> {
  const entries: Record<string, Uint8Array> = {};
  for await (const entry of reader.entries()) {
    entries[entry.name] = await collect(await entry.open());
  }
  return entries;
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      total += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return concatChunks(chunks, total);
}

function concatChunks(chunks: Uint8Array[], total?: number): Uint8Array {
  const length = total ?? chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'bytefold-writer-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
