import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const CHILD_SCRIPT = String.raw`
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(process.env.BYTEFOLD_DEFLATE64_MODULE_PATH);
const { createDeflate64DecompressStream } = await import(moduleUrl.href);

function buildStoredBlock(payloadLength, isFinal) {
  const out = new Uint8Array(5 + payloadLength);
  out[0] = isFinal ? 0x01 : 0x00;
  out[1] = payloadLength & 0xff;
  out[2] = (payloadLength >>> 8) & 0xff;
  const nlen = payloadLength ^ 0xffff;
  out[3] = nlen & 0xff;
  out[4] = (nlen >>> 8) & 0xff;
  out.fill(0x41, 5);
  return out;
}

const transform = createDeflate64DecompressStream();
const writer = transform.writable.getWriter();
const reader = transform.readable.getReader();
let outputBytes = 0;
const drain = (async () => {
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    outputBytes += value?.length ?? 0;
  }
})();

global.gc();
const before = process.memoryUsage();
for (let i = 0; i < 40000; i += 1) {
  await writer.write(buildStoredBlock(256, false));
}
await new Promise((resolve) => setTimeout(resolve, 0));
global.gc();
global.gc();
const mid = process.memoryUsage();
await writer.write(buildStoredBlock(0, true));
await writer.close();
await drain;
global.gc();
global.gc();
const after = process.memoryUsage();

console.log(JSON.stringify({
  beforeArrayBuffersBytes: before.arrayBuffers,
  midArrayBuffersBytes: mid.arrayBuffers,
  afterArrayBuffersBytes: after.arrayBuffers,
  outputBytes
}));
`;

const DYNAMIC_TREE_SCRIPT = String.raw`
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(process.env.BYTEFOLD_DEFLATE64_MODULE_PATH);
const { createDeflate64DecompressStream } = await import(moduleUrl.href);

class BitWriter {
  bytes = [];
  bitBuffer = 0;
  bitCount = 0;

  writeBits(value, count) {
    for (let i = 0; i < count; i += 1) {
      this.bitBuffer |= ((value >>> i) & 1) << this.bitCount;
      this.bitCount += 1;
      if (this.bitCount === 8) {
        this.bytes.push(this.bitBuffer);
        this.bitBuffer = 0;
        this.bitCount = 0;
      }
    }
  }

  finish() {
    if (this.bitCount > 0) this.bytes.push(this.bitBuffer);
    return Uint8Array.from(this.bytes);
  }
}

const writer = new BitWriter();
writer.writeBits(1, 1); // final block
writer.writeBits(2, 2); // dynamic Huffman
writer.writeBits(0, 5); // 257 literal/length codes
writer.writeBits(0, 5); // one distance code
writer.writeBits(14, 4); // 18 code-length alphabet entries
const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1];
for (const symbol of codeLengthOrder) {
  writer.writeBits(symbol === 18 ? 1 : symbol === 0 || symbol === 1 ? 2 : 0, 3);
}
writer.writeBits(0, 1); // repeat 65 zero lengths; this bit ends byte nine
writer.writeBits(54, 7);
writer.writeBits(3, 2); // literal 65 has code length one
writer.writeBits(0, 1);
writer.writeBits(127, 7); // repeat 138 zero lengths
writer.writeBits(0, 1);
writer.writeBits(41, 7); // repeat another 52 zero lengths
writer.writeBits(3, 2); // end-of-block has code length one
writer.writeBits(1, 2); // one zero-length distance code means no distances
writer.writeBits(0, 1); // literal "A"
writer.writeBits(1, 1); // end-of-block

const compressed = writer.finish();
const transform = createDeflate64DecompressStream();
const streamWriter = transform.writable.getWriter();
const outputPromise = new Response(transform.readable).arrayBuffer();
await streamWriter.write(compressed.subarray(0, 9));
await streamWriter.write(compressed.subarray(9));
await streamWriter.close();
const output = new Uint8Array(await outputPromise);
console.log(new TextDecoder().decode(output));
`;

test('deflate64 releases consumed input chunks during active decode', () => {
  const modulePath = path.join(process.cwd(), 'dist/compression/deflate64.js');
  const result = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', CHILD_SCRIPT], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      BYTEFOLD_DEFLATE64_MODULE_PATH: modulePath
    }
  });

  assert.equal(result.error, undefined, `spawn failed: ${result.error?.message ?? 'unknown error'}`);
  assert.equal(result.status, 0, `expected success, got status=${result.status}\n${result.stdout}\n${result.stderr}`);
  const payload = JSON.parse(result.stdout) as {
    beforeArrayBuffersBytes: number;
    midArrayBuffersBytes: number;
    afterArrayBuffersBytes: number;
    outputBytes: number;
  };

  assert.equal(payload.outputBytes, 10240000);
  assert.ok(payload.midArrayBuffersBytes <= 2 * 1024 * 1024, `expected bounded mid-stream arrayBuffers, got ${payload.midArrayBuffersBytes}`);
  assert.ok(payload.afterArrayBuffersBytes <= 1024 * 1024, `expected low retained arrayBuffers after close, got ${payload.afterArrayBuffersBytes}`);
});

test('deflate64 preserves a pending dynamic-tree repeat and accepts a literal-only tree', () => {
  const modulePath = path.join(process.cwd(), 'dist/compression/deflate64.js');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', DYNAMIC_TREE_SCRIPT], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      BYTEFOLD_DEFLATE64_MODULE_PATH: modulePath
    }
  });

  assert.equal(result.error, undefined, `spawn failed: ${result.error?.message ?? 'unknown error'}`);
  assert.equal(result.status, 0, `expected success, got status=${result.status}\n${result.stdout}\n${result.stderr}`);
  assert.equal(result.stdout.trim(), 'A');
});
