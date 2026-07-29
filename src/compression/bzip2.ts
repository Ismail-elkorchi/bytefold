import { throwIfAborted } from '../abort.js';
import { CompressionError } from '../compress/errors.js';
import { DEFAULT_RESOURCE_LIMITS } from '../limits.js';
import { computeRatioLimitBytes } from './ratio.js';

const BLOCK_MAGIC = 0x314159265359n;
const END_MAGIC = 0x177245385090n;
const MAX_CODE_LENGTH = 20;
const GROUP_SIZE = 50;

const RUNA = 0;
const RUNB = 1;
const OUTPUT_CHUNK_SIZE = 8192;
const DEFAULT_MAX_BLOCK_SIZE = DEFAULT_RESOURCE_LIMITS.maxBzip2BlockSize;
const BZIP2_CRC_POLY = 0x04c11db7;
const BZIP2_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i << 24;
    for (let k = 0; k < 8; k += 1) {
      if ((crc & 0x80000000) !== 0) {
        crc = ((crc << 1) ^ BZIP2_CRC_POLY) >>> 0;
      } else {
        crc = (crc << 1) >>> 0;
      }
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

export type Bzip2DecompressOptions = {
  signal?: AbortSignal;
  maxOutputBytes?: bigint | number;
  maxCompressionRatio?: number;
  maxBlockSize?: number;
};

export function createBzip2DecompressStream(
  options: Bzip2DecompressOptions = {}
): ReadableWritablePair<Uint8Array, Uint8Array> {
  const chunks: Uint8Array[] = [];
  let totalIn = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk) {
      if (options.signal) throwIfAborted(options.signal);
      if (!chunk || chunk.length === 0) return;
      chunks.push(chunk);
      totalIn += chunk.length;
    },
    flush(controller) {
      if (options.signal) throwIfAborted(options.signal);
      const input = concatChunks(chunks);
      const decodeOptions: DecodeOptions = {
        compressedSize: totalIn,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
        ...(options.maxCompressionRatio !== undefined ? { maxCompressionRatio: options.maxCompressionRatio } : {}),
        ...(options.maxBlockSize !== undefined ? { maxBlockSize: options.maxBlockSize } : {})
      };
      const output = decodeBzip2(input, decodeOptions);
      for (const part of splitChunks(output, OUTPUT_CHUNK_SIZE)) {
        if (options.signal) throwIfAborted(options.signal);
        controller.enqueue(part);
      }
    }
  });
}

export function readBzip2BlockSize(data: Uint8Array): number | undefined {
  if (data.length < 4) return undefined;
  if (data[0] !== 0x42 || data[1] !== 0x5a || data[2] !== 0x68) return undefined;
  const level = (data[3] ?? 0) - 0x30;
  if (level < 1 || level > 9) return undefined;
  return level;
}

type DecodeOptions = {
  signal?: AbortSignal;
  maxOutputBytes?: bigint | number;
  maxCompressionRatio?: number;
  maxBlockSize?: number;
  compressedSize: number;
};

type DecodeState = {
  signal?: AbortSignal;
  maxOutputBytes?: bigint;
  maxRatioBytes?: bigint;
  totalOut: bigint;
  maxBlockSize?: number;
};

function decodeBzip2(input: Uint8Array, options: DecodeOptions): Uint8Array {
  if (input.length === 0) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Missing bzip2 stream header', {
      algorithm: 'bzip2'
    });
  }
  const maxOutputBytes = options.maxOutputBytes !== undefined ? toBigInt(options.maxOutputBytes) : undefined;
  const maxRatioBytes =
    options.maxCompressionRatio !== undefined
      ? computeRatioLimitBytes(BigInt(options.compressedSize), options.maxCompressionRatio)
      : undefined;
  const state: DecodeState = { totalOut: 0n };
  if (options.signal) state.signal = options.signal;
  if (maxOutputBytes !== undefined) state.maxOutputBytes = maxOutputBytes;
  if (maxRatioBytes !== undefined) state.maxRatioBytes = maxRatioBytes;
  if (options.maxBlockSize !== undefined) state.maxBlockSize = options.maxBlockSize;

  const outputChunks: Uint8Array[] = [];
  let offset = 0;
  while (offset < input.length) {
    const result = decodeBzip2Stream(input, offset, state);
    outputChunks.push(result.output);
    offset = result.offset;
  }
  return concatChunks(outputChunks);
}

function decodeBzip2Stream(
  input: Uint8Array,
  offset: number,
  state: DecodeState
): { output: Uint8Array; offset: number } {
  if (offset + 4 > input.length) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 header');
  }
  if (input[offset] !== 0x42 || input[offset + 1] !== 0x5a || input[offset + 2] !== 0x68) {
    const message = offset === 0 ? 'Invalid bzip2 header' : 'Trailing bytes after bzip2 stream';
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', message);
  }
  const level = (input[offset + 3] ?? 0) - 0x30;
  if (level < 1 || level > 9) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 block size');
  }
  const maxBlockSize =
    typeof state.maxBlockSize === 'number' && Number.isFinite(state.maxBlockSize)
      ? Math.max(1, Math.min(9, Math.floor(state.maxBlockSize)))
      : DEFAULT_MAX_BLOCK_SIZE;
  if (level > maxBlockSize) {
    throw new CompressionError(
      'COMPRESSION_RESOURCE_LIMIT',
      `BZip2 block size ${level} exceeds limit`,
      {
        algorithm: 'bzip2',
        context: {
          requiredBlockSize: String(level),
          limitBlockSize: String(maxBlockSize)
        }
      }
    );
  }
  const blockSizeBytes = level * 100000;
  const reader = new BitReader(input, offset + 4);

  let combinedCrc = 0;
  const outputChunks: Uint8Array[] = [];

  while (true) {
    if (state.signal) throwIfAborted(state.signal);
    const magic = reader.readUint48();
    if (magic === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Unexpected end of bzip2 stream');
    }
    if (magic === END_MAGIC) {
      const storedCombined = reader.readUint32();
      if (storedCombined === null) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 trailer');
      }
      if ((storedCombined >>> 0) !== (combinedCrc >>> 0)) {
        throw new CompressionError('COMPRESSION_BZIP2_CRC_MISMATCH', 'BZip2 combined CRC mismatch');
      }
      return { output: concatChunks(outputChunks), offset: reader.getByteOffset() };
    }
    if (magic !== BLOCK_MAGIC) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 block header');
    }

    const blockCrc = reader.readUint32();
    if (blockCrc === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 block CRC');
    }

    const randomized = reader.readBits(1);
    if (randomized === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 block header');
    }
    if (randomized !== 0) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Randomized bzip2 blocks are unsupported');
    }

    const origPtr = reader.readBits(24);
    if (origPtr === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 block header');
    }

    const inUse = readInUse(reader);
    const symbols: number[] = [];
    for (let i = 0; i < 256; i += 1) {
      if (inUse[i]) symbols.push(i);
    }
    const nInUse = symbols.length;
    if (nInUse === 0) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'No symbols defined in bzip2 block');
    }

    const alphaSize = nInUse + 2;
    const nGroups = reader.readBits(3);
    if (nGroups === null || nGroups < 2 || nGroups > 6) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 Huffman group count');
    }

    const nSelectors = reader.readBits(15);
    if (nSelectors === null || nSelectors < 1) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 selector count');
    }

    const selectors = readSelectors(reader, nGroups, nSelectors);
    const tables = readHuffmanTables(reader, nGroups, alphaSize);

    const decoded = new Uint8Array(blockSizeBytes);
    let decodedLength = 0;

    const mtf: number[] = [...symbols];
    let groupPos = 0;
    let selectorIndex = 0;
    let groupNo = 0;

    const decodeSymbol = () => {
      if (groupPos === 0) {
        groupPos = GROUP_SIZE;
        if (selectorIndex >= selectors.length) {
          throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Selector index out of range');
        }
        groupNo = selectors[selectorIndex++]!;
      }
      groupPos -= 1;
      return decodeHuffman(reader, tables[groupNo]!);
    };

    const eob = nInUse + 1;

    while (true) {
      if (state.signal) throwIfAborted(state.signal);
      let sym = decodeSymbol();
      if (sym === eob) break;

      if (sym === RUNA || sym === RUNB) {
        let run = 0;
        let increment = 1;
        while (sym === RUNA || sym === RUNB) {
          run += sym === RUNA ? increment : increment * 2;
          if (run > decoded.length - decodedLength) {
            throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'BZip2 block exceeds maximum size');
          }
          increment *= 2;
          sym = decodeSymbol();
        }
        const value = mtf[0]!;
        const runLength = run;
        for (let i = 0; i < runLength; i += 1) {
          decoded[decodedLength++] = value;
        }
        if (sym === eob) break;
      }

      const idx = sym - 1;
      if (idx < 0 || idx >= mtf.length) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'BZip2 MTF index out of range');
      }
      const value = mtf[idx]!;
      if (decodedLength >= decoded.length) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'BZip2 block exceeds maximum size');
      }
      decoded[decodedLength++] = value;
      mtf.splice(idx, 1);
      mtf.unshift(value);
    }

    if (origPtr >= decodedLength) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 block pointer');
    }

    const bwtBlock = decoded.subarray(0, decodedLength);
    const unbwt = inverseBwt(bwtBlock, origPtr);
    const rleDecoded = decodeRle1(unbwt, state);

    const crc = computeCrc(rleDecoded);
    if ((crc >>> 0) !== (blockCrc >>> 0)) {
      throw new CompressionError('COMPRESSION_BZIP2_CRC_MISMATCH', 'BZip2 block CRC mismatch');
    }

    combinedCrc = ((combinedCrc << 1) | (combinedCrc >>> 31)) ^ (crc >>> 0);

    state.totalOut += BigInt(rleDecoded.length);
    outputChunks.push(rleDecoded);
  }
}

class BitReader {
  private offset: number;
  private bitBuffer: bigint = 0n;
  private bitCount = 0;

  constructor(private readonly buffer: Uint8Array, offset = 0) {
    this.offset = offset;
  }

  readBits(count: number): number | null {
    if (count <= 0) return 0;
    while (this.bitCount < count) {
      if (this.offset >= this.buffer.length) return null;
      this.bitBuffer = (this.bitBuffer << 8n) | BigInt(this.buffer[this.offset++]!);
      this.bitCount += 8;
    }
    const shift = BigInt(this.bitCount - count);
    const mask = (1n << BigInt(count)) - 1n;
    const value = Number((this.bitBuffer >> shift) & mask);
    this.bitCount -= count;
    if (this.bitCount === 0) {
      this.bitBuffer = 0n;
    } else {
      this.bitBuffer = this.bitBuffer & ((1n << BigInt(this.bitCount)) - 1n);
    }
    return value;
  }

  readUint32(): number | null {
    const high = this.readBits(16);
    const low = this.readBits(16);
    if (high === null || low === null) return null;
    return ((high << 16) | low) >>> 0;
  }

  readUint48(): bigint | null {
    const high = this.readBits(24);
    const low = this.readBits(24);
    if (high === null || low === null) return null;
    return (BigInt(high) << 24n) | BigInt(low);
  }

  getByteOffset(): number {
    return this.offset;
  }
}

type HuffmanTable = {
  minLen: number;
  maxLen: number;
  limit: Int32Array;
  base: Int32Array;
  perm: Int32Array;
};

function readInUse(reader: BitReader): boolean[] {
  const inUse = new Array(256).fill(false);
  const inUse16 = new Array(16).fill(false);
  for (let i = 0; i < 16; i += 1) {
    const bit = reader.readBits(1);
    if (bit === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 in-use map');
    }
    inUse16[i] = bit === 1;
  }
  for (let i = 0; i < 16; i += 1) {
    if (!inUse16[i]) continue;
    for (let j = 0; j < 16; j += 1) {
      const bit = reader.readBits(1);
      if (bit === null) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 in-use map');
      }
      if (bit === 1) inUse[i * 16 + j] = true;
    }
  }
  return inUse;
}

function readSelectors(reader: BitReader, groups: number, selectorCount: number): number[] {
  const selectors: number[] = new Array(selectorCount);
  const mtf: number[] = [];
  for (let i = 0; i < groups; i += 1) mtf.push(i);
  for (let i = 0; i < selectorCount; i += 1) {
    let count = 0;
    while (true) {
      const bit = reader.readBits(1);
      if (bit === null) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 selector');
      }
      if (bit === 0) break;
      count += 1;
    }
    if (count >= mtf.length) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 selector');
    }
    const value = mtf.splice(count, 1)[0]!;
    mtf.unshift(value);
    selectors[i] = value;
  }
  return selectors;
}

function readHuffmanTables(reader: BitReader, groups: number, alphaSize: number): HuffmanTable[] {
  const tables: HuffmanTable[] = [];
  for (let g = 0; g < groups; g += 1) {
    let currLen = reader.readBits(5);
    if (currLen === null || currLen < 1 || currLen > MAX_CODE_LENGTH) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 code length');
    }
    const lengths = new Array(alphaSize).fill(0);
    for (let i = 0; i < alphaSize; i += 1) {
      while (true) {
        const bit = reader.readBits(1);
        if (bit === null) {
          throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 Huffman table');
        }
        if (bit === 0) break;
        const bit2 = reader.readBits(1);
        if (bit2 === null) {
          throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 Huffman table');
        }
        currLen += bit2 === 0 ? 1 : -1;
        if (currLen < 1 || currLen > MAX_CODE_LENGTH) {
          throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 code length');
        }
      }
      lengths[i] = currLen;
    }
    tables.push(buildHuffmanTable(lengths));
  }
  return tables;
}

function buildHuffmanTable(lengths: number[]): HuffmanTable {
  let minLen = Infinity;
  let maxLen = 0;
  for (const len of lengths) {
    if (len > maxLen) maxLen = len;
    if (len < minLen) minLen = len;
  }
  if (!Number.isFinite(minLen) || maxLen === 0) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 Huffman table');
  }
  let availableCodes = 1;
  for (let length = 1; length <= maxLen; length += 1) {
    availableCodes *= 2;
    for (const value of lengths) {
      if (value === length) availableCodes -= 1;
    }
    if (availableCodes < 0) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Over-subscribed bzip2 Huffman table');
    }
  }

  const limit = new Int32Array(maxLen + 1);
  const base = new Int32Array(maxLen + 2);
  const perm: number[] = [];

  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i]!;
    base[len + 1] = (base[len + 1] ?? 0) + 1;
  }
  for (let i = 1; i < base.length; i += 1) {
    base[i] = (base[i] ?? 0) + (base[i - 1] ?? 0);
  }

  for (let i = minLen; i <= maxLen; i += 1) {
    for (let j = 0; j < lengths.length; j += 1) {
      if (lengths[j] === i) perm.push(j);
    }
  }

  let vec = 0;
  for (let i = minLen; i <= maxLen; i += 1) {
    vec += base[i + 1]! - base[i]!;
    limit[i] = vec - 1;
    vec <<= 1;
  }
  for (let i = minLen + 1; i <= maxLen; i += 1) {
    base[i] = ((limit[i - 1]! + 1) << 1) - base[i]!;
  }

  return {
    minLen,
    maxLen,
    limit,
    base,
    perm: Int32Array.from(perm)
  };
}

function decodeHuffman(reader: BitReader, table: HuffmanTable): number {
  let codeLength = table.minLen;
  let code = reader.readBits(codeLength);
  if (code === null) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 data');
  }
  while (codeLength <= table.maxLen && code > table.limit[codeLength]!) {
    const bit = reader.readBits(1);
    if (bit === null) {
      throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 data');
    }
    code = (code << 1) | bit;
    codeLength += 1;
  }
  if (codeLength > table.maxLen) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 Huffman code');
  }
  const index = code - table.base[codeLength]!;
  if (index < 0 || index >= table.perm.length) {
    throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Invalid bzip2 Huffman code');
  }
  return table.perm[index]!;
}

function inverseBwt(data: Uint8Array, origPtr: number): Uint8Array {
  const n = data.length;
  const counts = new Int32Array(256);
  for (let i = 0; i < n; i += 1) {
    const value = data[i] ?? 0;
    counts[value] = (counts[value] ?? 0) + 1;
  }
  const cumulative = new Int32Array(257);
  for (let i = 0; i < 256; i += 1) {
    cumulative[i + 1] = cumulative[i]! + counts[i]!;
  }
  const tt = new Int32Array(n);
  const running = cumulative.slice(0, 256);
  for (let i = 0; i < n; i += 1) {
    const value = data[i]!;
    tt[running[value] ?? 0] = i;
    running[value] = (running[value] ?? 0) + 1;
  }
  let t = tt[origPtr]!;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = data[t]!;
    t = tt[t]!;
  }
  return out;
}

function decodeRle1(data: Uint8Array, state: DecodeState): Uint8Array {
  const blockOutputLimit = resolveBzip2BlockOutputLimit(state);
  let outputLength = 0;
  let runByte = -1;
  let runCount = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (state.signal && (i & 0x3fff) === 0) throwIfAborted(state.signal);
    const value = data[i]!;
    outputLength += 1;
    if (value === runByte) {
      runCount += 1;
    } else {
      runByte = value;
      runCount = 1;
    }
    if (runCount === 4) {
      if (i + 1 >= data.length) {
        throw new CompressionError('COMPRESSION_BZIP2_BAD_DATA', 'Truncated bzip2 RLE data');
      }
      const extra = data[++i]!;
      outputLength += extra;
      runCount = 0;
      runByte = -1;
    }
    if (outputLength > blockOutputLimit) {
      enforceBzip2OutputLimit(state, outputLength);
    }
  }

  const output = new Uint8Array(outputLength);
  let outputOffset = 0;
  runByte = -1;
  runCount = 0;
  for (let i = 0; i < data.length; i += 1) {
    const value = data[i]!;
    output[outputOffset++] = value;
    if (value === runByte) {
      runCount += 1;
    } else {
      runByte = value;
      runCount = 1;
    }
    if (runCount === 4) {
      const extra = data[++i]!;
      output.fill(value, outputOffset, outputOffset + extra);
      outputOffset += extra;
      runCount = 0;
      runByte = -1;
    }
  }
  return output;
}

function resolveBzip2BlockOutputLimit(state: DecodeState): number {
  let remaining: bigint | undefined;
  if (state.maxOutputBytes !== undefined) {
    remaining = state.maxOutputBytes - state.totalOut;
  }
  if (state.maxRatioBytes !== undefined) {
    const ratioRemaining = state.maxRatioBytes - state.totalOut;
    if (remaining === undefined || ratioRemaining < remaining) remaining = ratioRemaining;
  }
  if (remaining === undefined || remaining > BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number.POSITIVE_INFINITY;
  }
  return remaining < 0n ? -1 : Number(remaining);
}

function enforceBzip2OutputLimit(state: DecodeState, blockBytes: number): void {
  const observed = state.totalOut + BigInt(blockBytes);
  if (state.maxOutputBytes !== undefined && observed > state.maxOutputBytes) {
    throwBzip2OutputLimit('maxOutputBytes', state.maxOutputBytes, observed);
  }
  if (state.maxRatioBytes !== undefined && observed > state.maxRatioBytes) {
    throwBzip2OutputLimit('maxCompressionRatio', state.maxRatioBytes, observed);
  }
}

function throwBzip2OutputLimit(name: string, limit: bigint, observed: bigint): never {
  throw new CompressionError('COMPRESSION_RESOURCE_LIMIT', `BZip2 output exceeds ${name}`, {
    algorithm: 'bzip2',
    context: {
      limitBytes: limit.toString(),
      observedBytes: observed.toString()
    }
  });
}

function computeCrc(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    const idx = ((crc >>> 24) ^ data[i]!) & 0xff;
    crc = ((crc << 8) ^ BZIP2_CRC_TABLE[idx]!) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0]!;
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function splitChunks(data: Uint8Array, chunkSize = 65536): Uint8Array[] {
  if (data.length <= chunkSize) return [data];
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += chunkSize) {
    chunks.push(data.subarray(i, Math.min(i + chunkSize, data.length)));
  }
  return chunks;
}

function toBigInt(value: bigint | number): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}
