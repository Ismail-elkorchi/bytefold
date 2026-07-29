import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CompressionError,
  createCompressor,
  createDecompressor,
  getCompressionCapabilities,
  type CompressionAlgorithm,
  type CompressionProgressEvent
} from '@ismail-elkorchi/bytefold/compress';

const encoder = new TextEncoder();
const algorithms: CompressionAlgorithm[] = ['gzip', 'deflate-raw', 'deflate', 'brotli', 'zstd', 'bzip2', 'xz'];
const input = encoder.encode('bytefold-compress-test-'.repeat(1024));
const caps = getCompressionCapabilities();

test('compression capability limitations are deduplicated', () => {
  assert.equal(new Set(caps.limitations).size, caps.limitations.length);
});

for (const algorithm of algorithms) {
  test(`compress roundtrip (${algorithm})`, async (t) => {
    const support = caps.algorithms[algorithm];
    if (!support.canCompress || !support.canDecompress) {
      t.skip(`COMPRESSION_UNSUPPORTED_ALGORITHM: ${algorithm} (${support.backend})`);
      return;
    }

    const compressEvents: CompressionProgressEvent[] = [];
    const decompressEvents: CompressionProgressEvent[] = [];

    const compressor = createCompressor({
      algorithm,
      onProgress: (ev) => compressEvents.push(ev)
    });
    const decompressor = createDecompressor({
      algorithm,
      onProgress: (ev) => decompressEvents.push(ev)
    });

    const compressed = await collect(
      streamFromChunkSize(input, 31).pipeThrough(compressor)
    );
    const output = await collect(
      streamFromChunkSize(compressed, 1).pipeThrough(decompressor)
    );
    assert.deepEqual(output, input);
    assertMonotonic(compressEvents, algorithm, 'compress');
    assertMonotonic(decompressEvents, algorithm, 'decompress');
  });
}

test('compress aborts with signal', async (t) => {
  const candidates = algorithms.filter(
    (algorithm) => caps.algorithms[algorithm].canCompress && caps.algorithms[algorithm].canDecompress
  );
  if (candidates.length === 0) {
    t.skip('no supported algorithms');
    return;
  }
  const algorithm = candidates[0]!;
  const controller = new AbortController();
  let aborted = false;

  const compressor = createCompressor({
    algorithm,
    signal: controller.signal,
    onProgress: () => {
      if (!aborted) {
        aborted = true;
        controller.abort();
      }
    }
  });

  await assert.rejects(async () => {
    await collect(
      streamFromChunkSize(new Uint8Array(256 * 1024), 64 * 1024).pipeThrough(compressor)
    );
  }, (err: unknown) => {
    if (!err || typeof err !== 'object') return false;
    return (err as { name?: string }).name === 'AbortError';
  });
});

test('unsupported algorithms throw typed errors', (t) => {
  const unsupportedCompress = algorithms.find((algorithm) => !caps.algorithms[algorithm].canCompress);
  if (!unsupportedCompress) {
    t.skip('all algorithms supported for compression');
    return;
  }
  assert.throws(
    () => createCompressor({ algorithm: unsupportedCompress }),
    (err: unknown) => err instanceof CompressionError && err.code === 'COMPRESSION_UNSUPPORTED_ALGORITHM'
  );
});

test('unsupported algorithms throw typed errors (decompress)', (t) => {
  const unsupportedDecompress = algorithms.find((algorithm) => !caps.algorithms[algorithm].canDecompress);
  if (!unsupportedDecompress) {
    t.skip('all algorithms supported for decompression');
    return;
  }
  assert.throws(
    () => createDecompressor({ algorithm: unsupportedDecompress }),
    (err: unknown) => err instanceof CompressionError && err.code === 'COMPRESSION_UNSUPPORTED_ALGORITHM'
  );
});

test('invalid compression options fail synchronously with a typed error', () => {
  assert.throws(
    () => createCompressor({ algorithm: 'gzip', level: 10 }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'level'
  );
  assert.throws(
    () => createCompressor({ algorithm: 'gzip', quality: 4 }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'quality'
  );
  assert.throws(
    () => createCompressor({ algorithm: 'zstd', level: 23 }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'level'
  );
  assert.throws(
    () => createDecompressor({ algorithm: 'gzip', maxOutputBytes: -1 }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'maxOutputBytes'
  );
  assert.throws(
    () => createDecompressor({ algorithm: 'gzip', maxCompressionRatio: Number.POSITIVE_INFINITY }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'maxCompressionRatio'
  );
  assert.throws(
    () =>
      createDecompressor({
        algorithm: 'xz',
        limits: { maxXzIndexRecords: -1 }
      }),
    (err: unknown) =>
      err instanceof CompressionError &&
      err.code === 'COMPRESSION_INVALID_OPTIONS' &&
      err.context?.['option'] === 'limits.maxXzIndexRecords'
  );
});

test('backend decompression failures use the compression error contract', async () => {
  const backendAlgorithms: CompressionAlgorithm[] = [
    'gzip',
    'deflate',
    'deflate-raw',
    'brotli',
    'zstd'
  ];
  for (const algorithm of backendAlgorithms) {
    if (!caps.algorithms[algorithm].canDecompress) continue;
    await assert.rejects(
      () =>
        collect(
          streamFromBytes(new Uint8Array([0x00, 0x01, 0x02])).pipeThrough(
            createDecompressor({ algorithm })
          )
        ),
      (err: unknown) =>
        err instanceof CompressionError &&
        err.code === 'COMPRESSION_BAD_DATA' &&
        err.algorithm === algorithm
    );
  }
});

test('zstd decompression concatenates standard frames and skips skippable frames', async (t) => {
  if (!caps.algorithms.zstd.canCompress || !caps.algorithms.zstd.canDecompress) {
    t.skip('zstd is unavailable');
    return;
  }
  const first = await collect(
    streamFromBytes(encoder.encode('first')).pipeThrough(createCompressor({ algorithm: 'zstd' }))
  );
  const second = await collect(
    streamFromBytes(encoder.encode('second')).pipeThrough(createCompressor({ algorithm: 'zstd' }))
  );
  const skippable = new Uint8Array([
    0x50, 0x2a, 0x4d, 0x18,
    0x03, 0x00, 0x00, 0x00,
    0xaa, 0xbb, 0xcc
  ]);
  const framed = concatBytes([skippable, first, skippable, second, skippable]);
  const output = await collect(
    streamFromChunkSize(framed, 1).pipeThrough(createDecompressor({ algorithm: 'zstd' }))
  );
  assert.equal(new TextDecoder().decode(output), 'firstsecond');
});

test('zstd rejects truncated and reserved framing before backend truncation can be hidden', async (t) => {
  if (!caps.algorithms.zstd.canDecompress) {
    t.skip('zstd is unavailable');
    return;
  }
  const malformed = [
    new Uint8Array([0x50, 0x2a, 0x4d, 0x18, 0x01, 0x00, 0x00, 0x00]),
    new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x08]),
    new Uint8Array([
      0x28, 0xb5, 0x2f, 0xfd,
      0x20, 0x01,
      0x0d, 0x00, 0x00,
      0xff
    ])
  ];
  for (const bytes of malformed) {
    await assert.rejects(
      () =>
        collect(
          streamFromChunkSize(bytes, 1).pipeThrough(
            createDecompressor({ algorithm: 'zstd' })
          )
        ),
      (err: unknown) =>
        err instanceof CompressionError &&
        err.code === 'COMPRESSION_BAD_DATA' &&
        err.algorithm === 'zstd'
    );
  }
});

test('scientific-notation compression ratios are enforced exactly', async () => {
  const compressed = await collect(
    streamFromBytes(encoder.encode('ratio')).pipeThrough(createCompressor({ algorithm: 'gzip' }))
  );
  await assert.rejects(
    () =>
      collect(
        streamFromBytes(compressed).pipeThrough(
          createDecompressor({
            algorithm: 'gzip',
            maxCompressionRatio: Number.MIN_VALUE
          })
        )
      ),
    (err: unknown) =>
      err instanceof CompressionError && err.code === 'COMPRESSION_RESOURCE_LIMIT'
  );
});

function streamFromBytes(data: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    }
  });
}

function streamFromChunkSize(data: Uint8Array, chunkSize: number): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        controller.enqueue(data.slice(offset, offset + chunkSize));
      }
      controller.close();
    }
  });
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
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
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function assertMonotonic(
  events: CompressionProgressEvent[],
  algorithm: CompressionAlgorithm,
  kind: CompressionProgressEvent['kind']
): void {
  let lastIn = 0n;
  let lastOut = 0n;
  for (const ev of events) {
    assert.equal(ev.algorithm, algorithm);
    assert.equal(ev.kind, kind);
    assert.ok(ev.bytesIn >= lastIn);
    assert.ok(ev.bytesOut >= lastOut);
    lastIn = ev.bytesIn;
    lastOut = ev.bytesOut;
  }
}
