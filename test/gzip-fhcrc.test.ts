import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openArchive } from '@ismail-elkorchi/bytefold';
import { CompressionError } from '@ismail-elkorchi/bytefold/compress';

const FIXTURE_OK = new URL('../test/fixtures/gzip-fhcrc-ok.gz', import.meta.url);
const FIXTURE_BAD = new URL('../test/fixtures/gzip-fhcrc-bad.gz', import.meta.url);
const EXPECTED = new URL('../test/fixtures/expected/hello.txt', import.meta.url);

test('gzip FHCRC passes for valid header', async () => {
  const bytes = new Uint8Array(await readFile(FIXTURE_OK));
  const expected = new Uint8Array(await readFile(EXPECTED));
  const reader = await openArchive(bytes, { format: 'gz' });
  let sawEntry = false;
  for await (const entry of reader.entries()) {
    sawEntry = true;
    const data = await collect(await entry.open());
    assert.deepEqual(data, expected);
    assert.equal(entry.name, 'hello.txt');
  }
  assert.ok(sawEntry, 'gzip fhcrc fixture missing entry');
});

test('gzip FHCRC mismatch throws typed error', async () => {
  const bytes = new Uint8Array(await readFile(FIXTURE_BAD));
  await assert.rejects(
    () => openArchive(bytes, { format: 'gz' }),
    (err: unknown) => {
      if (!(err instanceof CompressionError)) return false;
      assert.equal(err.code, 'COMPRESSION_GZIP_BAD_HEADER');
      assert.doesNotThrow(() => JSON.stringify(err.toJSON()));
      return true;
    }
  );
});

test('gzip FNAME uses ISO-8859-1 byte-to-code-point mapping', async () => {
  const bytes = new Uint8Array(await readFile(FIXTURE_OK));
  bytes[10] = 0x80;
  const headerCrc = crc32(bytes.subarray(0, 20));
  bytes[20] = headerCrc & 0xff;
  bytes[21] = (headerCrc >>> 8) & 0xff;

  const reader = await openArchive(bytes, { format: 'gz' });
  for await (const entry of reader.entries()) {
    assert.equal(entry.name, '\u0080ello.txt');
  }
});

test('gzip rejects invalid fixed header fields before invoking the backend', async () => {
  const valid = new Uint8Array(await readFile(FIXTURE_OK));
  const cases: Array<{ name: string; data: Uint8Array }> = [
    { name: 'truncated header', data: valid.subarray(0, 9) },
    {
      name: 'invalid magic',
      data: mutate(valid, (bytes) => {
        bytes[0] = 0;
      })
    },
    {
      name: 'unsupported compression method',
      data: mutate(valid, (bytes) => {
        bytes[2] = 0;
      })
    },
    {
      name: 'reserved flag',
      data: mutate(valid, (bytes) => {
        bytes[3] = bytes[3]! | 0x20;
      })
    }
  ];

  for (const { name, data } of cases) {
    await assert.rejects(
      () => openArchive(data, { format: 'gz' }),
      (err: unknown) => {
        assert.ok(err instanceof CompressionError, name);
        assert.equal(err.code, 'COMPRESSION_GZIP_BAD_HEADER', name);
        return true;
      }
    );
  }
});

function mutate(input: Uint8Array, update: (bytes: Uint8Array) => void): Uint8Array {
  const output = input.slice();
  update(output);
  return output;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
