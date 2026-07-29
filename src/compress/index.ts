import { createCompressTransform, createDecompressTransform, type CompressionProgress } from '../compression/streams.js';
import { ZipError } from '../errors.js';
import { CompressionError } from './errors.js';
import type { CompressionAlgorithm, CompressionCapabilities, CompressionOptions } from './types.js';
import type { ResourceLimits } from '../limits.js';
import { supportsWebCompressionStream } from '../compression/webStreams.js';

/** Compression algorithm, options, capabilities, and safety-profile types. */
export type { CompressionAlgorithm, CompressionCapabilities, CompressionOptions, SafetyProfile } from './types.js';
/** Compression backend and progress-event contract types. */
export type { CompressionBackend, CompressionProgressEvent } from './types.js';
/** Typed compression-domain error class. */
export { CompressionError } from './errors.js';
/** Stable compression error code union. */
export type { CompressionErrorCode } from './errors.js';

const RUNTIME = detectRuntime();
const WEB_PROBES: WebProbeResults | null =
  RUNTIME === 'bun' || RUNTIME === 'deno' || RUNTIME === 'web' ? probeWebCompression() : null;

/** Inspect compression support in the current runtime. */
export function getCompressionCapabilities(): CompressionCapabilities {
  const runtime = RUNTIME;
  const limitations: string[] = [];
  const limitationSet = new Set<string>();
  const addLimitation = (limitation: string) => {
    if (!limitationSet.has(limitation)) {
      limitationSet.add(limitation);
      limitations.push(limitation);
    }
  };
  const algorithms: CompressionCapabilities['algorithms'] = {
    gzip: { canCompress: false, canDecompress: false, backend: 'none' },
    deflate: { canCompress: false, canDecompress: false, backend: 'none' },
    'deflate-raw': { canCompress: false, canDecompress: false, backend: 'none' },
    brotli: { canCompress: false, canDecompress: false, backend: 'none' },
    zstd: { canCompress: false, canDecompress: false, backend: 'none' },
    bzip2: { canCompress: false, canDecompress: true, backend: 'pure-js' },
    xz: { canCompress: false, canDecompress: true, backend: 'pure-js' }
  };

  for (const algorithm of Object.keys(algorithms) as CompressionAlgorithm[]) {
    if (algorithm === 'bzip2') continue;
    if (algorithm === 'xz') continue;
    if (runtime === 'node') {
      const nodeSupport = probeNodeCompression(algorithm);
      const nodeCompress = nodeSupport?.canCompress ?? false;
      const nodeDecompress = nodeSupport?.canDecompress ?? false;
      if (nodeCompress || nodeDecompress) {
        algorithms[algorithm] = {
          canCompress: nodeCompress,
          canDecompress: nodeDecompress,
          backend: 'node-zlib'
        };
        continue;
      }
    }
    const webSupport = WEB_PROBES?.[algorithm] ?? {
      canCompress: false,
      canDecompress: false,
      backend: 'none' as const
    };
    if (webSupport.canCompress || webSupport.canDecompress) {
      algorithms[algorithm] = {
        canCompress: webSupport.canCompress,
        canDecompress: webSupport.canDecompress,
        backend: webSupport.backend
      };
    }
  }

  if (runtime === 'deno') {
    if (
      algorithms.brotli.canCompress ||
      algorithms.brotli.canDecompress ||
      algorithms.zstd.canCompress ||
      algorithms.zstd.canDecompress
    ) {
      addLimitation('Brotli and zstd are disabled on Deno for deterministic support.');
    }
    algorithms.brotli = { canCompress: false, canDecompress: false, backend: 'none' };
    algorithms.zstd = { canCompress: false, canDecompress: false, backend: 'none' };
  }

  if (runtime !== 'node' && WEB_PROBES?.note) {
    addLimitation(WEB_PROBES.note);
  }

  return { runtime, algorithms, limitations };
}

/** Create a readable/writable pair that compresses chunks with the selected algorithm. */
export function createCompressor(
  options: CompressionOptions
): ReadableWritablePair<Uint8Array, Uint8Array> {
  ensureSupported(options.algorithm, 'compress');
  const resolved = resolveCompressionLimits(options);
  const transformPromise = createCompressTransform({
    algorithm: options.algorithm,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.level !== undefined ? { level: options.level } : {}),
    ...(options.quality !== undefined ? { quality: options.quality } : {}),
    ...(resolved.maxOutputBytes !== undefined ? { maxOutputBytes: resolved.maxOutputBytes } : {}),
    ...(resolved.maxCompressionRatio !== undefined ? { maxCompressionRatio: resolved.maxCompressionRatio } : {}),
    ...(resolved.maxDictionaryBytes !== undefined ? { maxDictionaryBytes: resolved.maxDictionaryBytes } : {}),
    ...(resolved.maxBufferedInputBytes !== undefined ? { maxBufferedInputBytes: resolved.maxBufferedInputBytes } : {}),
    ...(options.safetyProfile ? { safetyProfile: options.safetyProfile } : {}),
    ...(options.onProgress
      ? {
          onProgress: (event: CompressionProgress) =>
            options.onProgress?.({
              kind: 'compress',
              algorithm: options.algorithm,
              bytesIn: event.bytesIn,
              bytesOut: event.bytesOut
            })
        }
      : {})
  }).catch((err) => {
    throw mapCompressionError(options.algorithm, err);
  });
  return createLazyTransform(transformPromise);
}

/** Create a readable/writable pair that decompresses chunks with the selected algorithm. */
export function createDecompressor(
  options: CompressionOptions
): ReadableWritablePair<Uint8Array, Uint8Array> {
  ensureSupported(options.algorithm, 'decompress');
  const resolved = resolveCompressionLimits(options);
  const transformPromise = createDecompressTransform({
    algorithm: options.algorithm,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(resolved.maxOutputBytes !== undefined ? { maxOutputBytes: resolved.maxOutputBytes } : {}),
    ...(resolved.maxCompressionRatio !== undefined ? { maxCompressionRatio: resolved.maxCompressionRatio } : {}),
    ...(resolved.maxDictionaryBytes !== undefined ? { maxDictionaryBytes: resolved.maxDictionaryBytes } : {}),
    ...(resolved.maxBufferedInputBytes !== undefined ? { maxBufferedInputBytes: resolved.maxBufferedInputBytes } : {}),
    ...(resolved.maxBzip2BlockSize !== undefined ? { maxBzip2BlockSize: resolved.maxBzip2BlockSize } : {}),
    ...(options.safetyProfile ? { safetyProfile: options.safetyProfile } : {}),
    ...(options.onProgress
      ? {
          onProgress: (event: CompressionProgress) =>
            options.onProgress?.({
              kind: 'decompress',
              algorithm: options.algorithm,
              bytesIn: event.bytesIn,
              bytesOut: event.bytesOut
            })
        }
      : {})
  }).catch((err) => {
    throw mapCompressionError(options.algorithm, err);
  });
  const base = createLazyTransform(transformPromise);
  return applyDecompressionGuards(base, options.algorithm, {
    ...(resolved.maxOutputBytes !== undefined ? { maxOutputBytes: resolved.maxOutputBytes } : {}),
    ...(resolved.maxCompressionRatio !== undefined ? { maxCompressionRatio: resolved.maxCompressionRatio } : {})
  });
}

function resolveCompressionLimits(options: CompressionOptions): {
  maxOutputBytes?: bigint | number;
  maxCompressionRatio?: number;
  maxDictionaryBytes?: bigint | number;
  maxBufferedInputBytes?: number;
  maxBzip2BlockSize?: number;
} {
  const limits = options.limits as (ResourceLimits & {
    maxTotalUncompressedBytes?: bigint | number;
    maxDictionaryBytes?: bigint | number;
  });
  const resolved: {
    maxOutputBytes?: bigint | number;
    maxCompressionRatio?: number;
    maxDictionaryBytes?: bigint | number;
    maxBufferedInputBytes?: number;
    maxBzip2BlockSize?: number;
  } = {};
  const maxOutputBytes =
    options.maxOutputBytes ??
    limits?.maxTotalDecompressedBytes ??
    limits?.maxTotalUncompressedBytes;
  if (maxOutputBytes !== undefined) resolved.maxOutputBytes = maxOutputBytes;
  const maxCompressionRatio = options.maxCompressionRatio ?? limits?.maxCompressionRatio;
  if (maxCompressionRatio !== undefined) resolved.maxCompressionRatio = maxCompressionRatio;
  const maxDictionaryBytes =
    options.maxDictionaryBytes ??
    limits?.maxXzDictionaryBytes ??
    limits?.maxDictionaryBytes;
  if (maxDictionaryBytes !== undefined) resolved.maxDictionaryBytes = maxDictionaryBytes;
  const maxBufferedInputBytes = options.maxBufferedInputBytes ?? limits?.maxXzBufferedBytes;
  if (maxBufferedInputBytes !== undefined) resolved.maxBufferedInputBytes = maxBufferedInputBytes;
  if (limits?.maxBzip2BlockSize !== undefined) resolved.maxBzip2BlockSize = limits.maxBzip2BlockSize;
  return resolved;
}

function mapCompressionError(algorithm: CompressionAlgorithm, err: unknown): CompressionError {
  if (err instanceof CompressionError) return err;
  if (err instanceof ZipError) {
    if (err.code === 'ZIP_UNSUPPORTED_METHOD' || err.code === 'ZIP_ZSTD_UNAVAILABLE') {
      return new CompressionError(
        'COMPRESSION_UNSUPPORTED_ALGORITHM',
        `Compression algorithm ${algorithm} is not supported in this runtime`,
        { algorithm, cause: err }
      );
    }
  }
  return new CompressionError('COMPRESSION_BACKEND_UNAVAILABLE', 'Compression backend failed', {
    algorithm,
    cause: err
  });
}

function applyDecompressionGuards(
  transform: ReadableWritablePair<Uint8Array, Uint8Array>,
  algorithm: CompressionAlgorithm,
  limits: {
    maxOutputBytes?: bigint | number;
    maxCompressionRatio?: number;
  }
): ReadableWritablePair<Uint8Array, Uint8Array> {
  const outputLimit = limits.maxOutputBytes !== undefined ? toBigInt(limits.maxOutputBytes) : undefined;
  const ratioLimit = limits.maxCompressionRatio;
  if (outputLimit === undefined && ratioLimit === undefined) {
    return transform;
  }

  const guardState = { inputTotal: 0n, outputTotal: 0n };
  const writer = transform.writable.getWriter();
  const guardedWritable = new WritableStream<Uint8Array>({
    async write(chunk) {
      guardState.inputTotal += BigInt(chunk.length);
      await writer.write(chunk);
    },
    async close() {
      await writer.close();
      writer.releaseLock();
    },
    async abort(reason) {
      await writer.abort(reason);
      writer.releaseLock();
    }
  });

  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const nextTotal = guardState.outputTotal + BigInt(chunk.length);
      if (outputLimit !== undefined && nextTotal > outputLimit) {
        throw new CompressionError('COMPRESSION_RESOURCE_LIMIT', 'Decompressed output exceeds limit', {
          algorithm,
          context: {
            limitBytes: outputLimit.toString(),
            observedBytes: nextTotal.toString()
          }
        });
      }
      if (ratioLimit !== undefined && Number.isFinite(ratioLimit) && ratioLimit > 0) {
        const allowedBytes = computeRatioLimitBytes(guardState.inputTotal, ratioLimit);
        if (nextTotal > allowedBytes) {
          throw new CompressionError(
            'COMPRESSION_RESOURCE_LIMIT',
            'Decompressed output exceeds maxCompressionRatio',
            {
              algorithm,
              context: {
                limitRatio: String(ratioLimit),
                inputBytes: guardState.inputTotal.toString(),
                allowedBytes: allowedBytes.toString(),
                observedBytes: nextTotal.toString()
              }
            }
          );
        }
      }
      guardState.outputTotal = nextTotal;
      controller.enqueue(chunk);
    }
  });
  return {
    readable: transform.readable.pipeThrough(limiter),
    writable: guardedWritable
  };
}

function toBigInt(value: bigint | number): bigint {
  return typeof value === 'bigint' ? value : BigInt(value);
}

function computeRatioLimitBytes(inputBytes: bigint, ratio: number): bigint {
  if (inputBytes === 0n) return 0n;
  const ratioText = normalizePositiveFiniteNumber(ratio);
  const [wholePart, fractionalPart = ''] = ratioText.split('.');
  const scale = 10n ** BigInt(fractionalPart.length);
  const numerator = BigInt(`${wholePart}${fractionalPart}`);
  return ceilDivide(inputBytes * numerator, scale);
}

function normalizePositiveFiniteNumber(value: number): string {
  const text = value.toString();
  if (!/[eE]/u.test(text)) return text;
  return value.toFixed(12).replace(/\.?0+$/u, '');
}

function ceilDivide(dividend: bigint, divisor: bigint): bigint {
  return (dividend + divisor - 1n) / divisor;
}

type CompressionMode = 'compress' | 'decompress';

function ensureSupported(algorithm: CompressionAlgorithm, mode: CompressionMode): void {
  const caps = getCompressionCapabilities();
  const supported =
    mode === 'compress'
      ? caps.algorithms[algorithm].canCompress
      : caps.algorithms[algorithm].canDecompress;
  if (!supported) {
    throw new CompressionError(
      'COMPRESSION_UNSUPPORTED_ALGORITHM',
      `Compression algorithm ${algorithm} is not supported in this runtime`,
      { algorithm }
    );
  }
}

function createLazyTransform(
  pairPromise: Promise<ReadableWritablePair<Uint8Array, Uint8Array>>
): ReadableWritablePair<Uint8Array, Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;

  const ensure = async () => {
    const pair = await pairPromise;
    if (!reader) reader = pair.readable.getReader();
    if (!writer) writer = pair.writable.getWriter();
    return { reader, writer };
  };

  const readable = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { reader: streamReader } = await ensure();
      const { value, done } = await streamReader.read();
      if (done) {
        controller.close();
        return;
      }
      if (value) controller.enqueue(value);
    },
    async cancel(reason) {
      const { reader: streamReader } = await ensure();
      await streamReader.cancel(reason);
    }
  });

  const writable = new WritableStream<Uint8Array>({
    async write(chunk) {
      const { writer: streamWriter } = await ensure();
      await streamWriter.write(chunk);
    },
    async close() {
      const { writer: streamWriter } = await ensure();
      await streamWriter.close();
    },
    async abort(reason) {
      const { writer: streamWriter } = await ensure();
      await streamWriter.abort(reason);
    }
  });

  return { readable, writable };
}

function detectRuntime(): CompressionCapabilities['runtime'] {
  if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') return 'bun';
  if (typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined') return 'deno';
  if (typeof process !== 'undefined' && !!process.versions?.node) return 'node';
  if (typeof CompressionStream !== 'undefined' || typeof DecompressionStream !== 'undefined') return 'web';
  return 'unknown';
}

type ProbeResult = {
  canCompress: boolean;
  canDecompress: boolean;
  backend: 'web' | 'none';
};
type WebProbeResults = Record<CompressionAlgorithm, ProbeResult> & { note?: string };

function probeWebCompression(): WebProbeResults {
  const hasCompressionStream = typeof CompressionStream !== 'undefined';
  const hasDecompressionStream = typeof DecompressionStream !== 'undefined';
  const results: WebProbeResults = {
    gzip: { canCompress: false, canDecompress: false, backend: 'none' },
    deflate: { canCompress: false, canDecompress: false, backend: 'none' },
    'deflate-raw': { canCompress: false, canDecompress: false, backend: 'none' },
    brotli: { canCompress: false, canDecompress: false, backend: 'none' },
    zstd: { canCompress: false, canDecompress: false, backend: 'none' },
    bzip2: { canCompress: false, canDecompress: false, backend: 'none' },
    xz: { canCompress: false, canDecompress: false, backend: 'none' }
  };
  const notes: string[] = [];
  if (!hasCompressionStream) {
    notes.push('CompressionStream constructor not available in this runtime');
  }
  if (!hasDecompressionStream) {
    notes.push('DecompressionStream constructor not available in this runtime');
  }
  const algorithms: CompressionAlgorithm[] = ['gzip', 'deflate', 'deflate-raw', 'brotli', 'zstd'];
  for (const algorithm of algorithms) {
    const canCompress = hasCompressionStream
      ? supportsWebCompressionStream(algorithm, 'compress')
      : false;
    const canDecompress = hasDecompressionStream
      ? supportsWebCompressionStream(algorithm, 'decompress')
      : false;
    results[algorithm] = {
      canCompress,
      canDecompress,
      backend: canCompress || canDecompress ? 'web' : 'none'
    };
  }
  if (notes.length > 0) {
    results.note = notes.join('; ');
  }
  return results;
}

function probeNodeCompression(
  algorithm: CompressionAlgorithm
): { canCompress: boolean; canDecompress: boolean } | null {
  if (typeof process === 'undefined' || !process.versions?.node) return null;
  const zlib = process.getBuiltinModule('node:zlib');
  if (algorithm === 'gzip' || algorithm === 'deflate' || algorithm === 'deflate-raw') {
    return { canCompress: true, canDecompress: true };
  }
  if (algorithm === 'brotli') {
    const isSupported =
      typeof zlib.createBrotliCompress === 'function' &&
      typeof zlib.createBrotliDecompress === 'function';
    return { canCompress: isSupported, canDecompress: isSupported };
  }
  if (algorithm === 'zstd') {
    const isSupported =
      typeof zlib.createZstdCompress === 'function' &&
      typeof zlib.createZstdDecompress === 'function';
    return { canCompress: isSupported, canDecompress: isSupported };
  }
  return null;
}
