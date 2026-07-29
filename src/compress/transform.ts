import { createCompressTransform, createDecompressTransform, type CompressionProgress } from '../compression/streams.js';
import { ZipError } from '../errors.js';
import { CompressionError } from './errors.js';
import type {
  CompressionAlgorithm,
  CompressorOptions,
  DecompressorOptions
} from './types.js';
import { computeRatioLimitBytes } from '../compression/ratio.js';
import { validateCompressionTuning } from '../compression/options.js';
import { requireCompressionCapability } from './capabilities.js';

/** Create a readable/writable pair that compresses chunks with the selected algorithm. */
export function createCompressor(
  options: CompressorOptions
): ReadableWritablePair<Uint8Array, Uint8Array> {
  const capability = requireCompressionCapability(options.algorithm, 'compress');
  validateCompressionTuning(options, capability.backend);
  const transformPromise = createCompressTransform({
    algorithm: options.algorithm,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.level !== undefined ? { level: options.level } : {}),
    ...(options.quality !== undefined ? { quality: options.quality } : {}),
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
    throw mapCompressionError(options.algorithm, 'compress', err);
  });
  return createLazyTransform(transformPromise, (err) =>
    mapCompressionError(options.algorithm, 'compress', err)
  );
}

/** Create a readable/writable pair that decompresses chunks with the selected algorithm. */
export function createDecompressor(
  options: DecompressorOptions
): ReadableWritablePair<Uint8Array, Uint8Array> {
  requireCompressionCapability(options.algorithm, 'decompress');
  const resolved = resolveCompressionLimits(options);
  validateDecompressorLimits(options.algorithm, resolved);
  const transformPromise = createDecompressTransform({
    algorithm: options.algorithm,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(resolved.maxOutputBytes !== undefined ? { maxOutputBytes: resolved.maxOutputBytes } : {}),
    ...(resolved.maxCompressionRatio !== undefined ? { maxCompressionRatio: resolved.maxCompressionRatio } : {}),
    ...(resolved.maxDictionaryBytes !== undefined ? { maxDictionaryBytes: resolved.maxDictionaryBytes } : {}),
    ...(resolved.maxBufferedInputBytes !== undefined ? { maxBufferedInputBytes: resolved.maxBufferedInputBytes } : {}),
    ...(resolved.maxXzIndexRecords !== undefined ? { maxXzIndexRecords: resolved.maxXzIndexRecords } : {}),
    ...(resolved.maxXzIndexBytes !== undefined ? { maxXzIndexBytes: resolved.maxXzIndexBytes } : {}),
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
    throw mapCompressionError(options.algorithm, 'decompress', err);
  });
  const base = createLazyTransform(transformPromise, (err) =>
    mapCompressionError(options.algorithm, 'decompress', err)
  );
  return applyDecompressionGuards(base, options.algorithm, {
    ...(resolved.maxOutputBytes !== undefined ? { maxOutputBytes: resolved.maxOutputBytes } : {}),
    ...(resolved.maxCompressionRatio !== undefined ? { maxCompressionRatio: resolved.maxCompressionRatio } : {})
  });
}

function resolveCompressionLimits(options: DecompressorOptions): {
  maxOutputBytes?: bigint | number;
  maxCompressionRatio?: number;
  maxDictionaryBytes?: bigint | number;
  maxBufferedInputBytes?: number;
  maxXzIndexRecords?: number;
  maxXzIndexBytes?: number;
  maxBzip2BlockSize?: number;
} {
  const limits = options.limits;
  const resolved: {
    maxOutputBytes?: bigint | number;
    maxCompressionRatio?: number;
    maxDictionaryBytes?: bigint | number;
    maxBufferedInputBytes?: number;
    maxXzIndexRecords?: number;
    maxXzIndexBytes?: number;
    maxBzip2BlockSize?: number;
  } = {};
  const maxOutputBytes =
    options.maxOutputBytes ??
    limits?.maxTotalDecompressedBytes;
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
  if (limits?.maxXzIndexRecords !== undefined) {
    resolved.maxXzIndexRecords = limits.maxXzIndexRecords;
  }
  if (limits?.maxXzIndexBytes !== undefined) {
    resolved.maxXzIndexBytes = limits.maxXzIndexBytes;
  }
  if (limits?.maxBzip2BlockSize !== undefined) resolved.maxBzip2BlockSize = limits.maxBzip2BlockSize;
  return resolved;
}

function validateDecompressorLimits(
  algorithm: CompressionAlgorithm,
  limits: {
    maxOutputBytes?: bigint | number;
    maxCompressionRatio?: number;
    maxDictionaryBytes?: bigint | number;
    maxBufferedInputBytes?: number;
    maxXzIndexRecords?: number;
    maxXzIndexBytes?: number;
    maxBzip2BlockSize?: number;
  }
): void {
  validateByteLimit(algorithm, 'maxOutputBytes', limits.maxOutputBytes, true);
  validateByteLimit(algorithm, 'maxDictionaryBytes', limits.maxDictionaryBytes, true);
  validateByteLimit(algorithm, 'maxBufferedInputBytes', limits.maxBufferedInputBytes, true);
  validateByteLimit(algorithm, 'limits.maxXzIndexRecords', limits.maxXzIndexRecords, true);
  validateByteLimit(algorithm, 'limits.maxXzIndexBytes', limits.maxXzIndexBytes, true);
  if (
    limits.maxCompressionRatio !== undefined &&
    (!Number.isFinite(limits.maxCompressionRatio) || limits.maxCompressionRatio <= 0)
  ) {
    throwInvalidOption(
      algorithm,
      'maxCompressionRatio',
      'maxCompressionRatio must be a positive finite number'
    );
  }
  if (
    limits.maxBzip2BlockSize !== undefined &&
    (!Number.isInteger(limits.maxBzip2BlockSize) ||
      limits.maxBzip2BlockSize < 1 ||
      limits.maxBzip2BlockSize > 9)
  ) {
    throwInvalidOption(
      algorithm,
      'limits.maxBzip2BlockSize',
      'maxBzip2BlockSize must be an integer from 1 through 9'
    );
  }
}

function validateByteLimit(
  algorithm: CompressionAlgorithm,
  name: string,
  value: bigint | number | undefined,
  allowZero: boolean
): void {
  if (value === undefined) return;
  const minimum = allowZero ? 0 : 1;
  const isValid =
    typeof value === 'bigint'
      ? value >= BigInt(minimum)
      : Number.isSafeInteger(value) && value >= minimum;
  if (!isValid) {
    throwInvalidOption(
      algorithm,
      name,
      `${name} must be ${allowZero ? 'a non-negative' : 'a positive'} integer; use bigint above Number.MAX_SAFE_INTEGER`
    );
  }
}

function throwInvalidOption(
  algorithm: CompressionAlgorithm,
  option: string,
  message: string
): never {
  throw new CompressionError('COMPRESSION_INVALID_OPTIONS', message, {
    algorithm,
    context: { option }
  });
}

function mapCompressionError(
  algorithm: CompressionAlgorithm,
  mode: CompressionMode,
  err: unknown
): unknown {
  if (err instanceof CompressionError) return err;
  if (isAbortError(err)) return err;
  if (err instanceof ZipError) {
    if (err.code === 'ZIP_UNSUPPORTED_METHOD' || err.code === 'ZIP_ZSTD_UNAVAILABLE') {
      return new CompressionError(
        'COMPRESSION_UNSUPPORTED_ALGORITHM',
        `Compression algorithm ${algorithm} is not supported in this runtime`,
        { algorithm, cause: err }
      );
    }
  }
  const code = mode === 'decompress' ? 'COMPRESSION_BAD_DATA' : 'COMPRESSION_BACKEND_UNAVAILABLE';
  const message =
    mode === 'decompress'
      ? `Invalid or corrupt ${algorithm} data`
      : `Compression backend failed for ${algorithm}`;
  return new CompressionError(code, message, {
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

type CompressionMode = 'compress' | 'decompress';

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    err.name === 'AbortError'
  );
}

function createLazyTransform(
  pairPromise: Promise<ReadableWritablePair<Uint8Array, Uint8Array>>,
  mapError: (err: unknown) => unknown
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
      try {
        const { reader: streamReader } = await ensure();
        const { value, done } = await streamReader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (err) {
        throw mapError(err);
      }
    },
    async cancel(reason) {
      try {
        const { reader: streamReader } = await ensure();
        await streamReader.cancel(reason);
      } catch (err) {
        throw mapError(err);
      }
    }
  });

  const writable = new WritableStream<Uint8Array>({
    async write(chunk) {
      try {
        const { writer: streamWriter } = await ensure();
        await streamWriter.write(chunk);
      } catch (err) {
        throw mapError(err);
      }
    },
    async close() {
      try {
        const { writer: streamWriter } = await ensure();
        await streamWriter.close();
      } catch (err) {
        throw mapError(err);
      }
    },
    async abort(reason) {
      try {
        const { writer: streamWriter } = await ensure();
        await streamWriter.abort(reason);
      } catch (err) {
        throw mapError(err);
      }
    }
  });

  return { readable, writable };
}
