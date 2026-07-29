import { Duplex } from 'node:stream';
import {
  createBrotliCompress,
  createBrotliDecompress,
  createDeflate,
  createDeflateRaw,
  createGunzip,
  createGzip,
  createInflate,
  createInflateRaw,
  createZstdCompress,
  createZstdDecompress,
  constants
} from 'node:zlib';
import type { CompressionAlgorithm, CompressionMode, CompressionTransformOptions } from './streams.js';

function toWebTransform(duplex: Duplex, signal?: AbortSignal): ReadableWritablePair<Uint8Array, Uint8Array> {
  if (signal) {
    if (signal.aborted) {
      duplex.destroy(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
    } else {
      const onAbort = () => {
        duplex.destroy(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      duplex.once('close', () => signal.removeEventListener('abort', onAbort));
    }
  }
  const { readable, writable } = Duplex.toWeb(duplex);
  return {
    readable: readable as ReadableStream<Uint8Array>,
    writable: writable as WritableStream<Uint8Array>
  };
}

function supports(algorithm: CompressionAlgorithm, mode: CompressionMode): boolean {
  switch (algorithm) {
    case 'gzip':
      return true;
    case 'deflate-raw':
      return true;
    case 'deflate':
      return true;
    case 'brotli':
      return typeof createBrotliCompress === 'function' && typeof createBrotliDecompress === 'function';
    case 'zstd':
      if (mode === 'compress') {
        return typeof createZstdCompress === 'function';
      }
      return typeof createZstdDecompress === 'function';
    case 'bzip2':
      return false;
    case 'xz':
      return false;
    default: {
      const exhaustive: never = algorithm;
      return exhaustive;
    }
  }
}

function create(
  algorithm: CompressionAlgorithm,
  mode: CompressionMode,
  options?: CompressionTransformOptions
): ReadableWritablePair<Uint8Array, Uint8Array> {
  const signal = options?.signal;
  switch (algorithm) {
    case 'gzip': {
      const stream =
        mode === 'compress'
          ? createGzip(options?.level !== undefined ? { level: options.level } : undefined)
          : createGunzip();
      return toWebTransform(stream, signal);
    }
    case 'deflate': {
      const stream =
        mode === 'compress'
          ? createDeflate(options?.level !== undefined ? { level: options.level } : undefined)
          : createInflate();
      return toWebTransform(stream, signal);
    }
    case 'deflate-raw': {
      const stream =
        mode === 'compress'
          ? createDeflateRaw(options?.level !== undefined ? { level: options.level } : undefined)
          : createInflateRaw();
      return toWebTransform(stream, signal);
    }
    case 'brotli': {
      if (!supports('brotli', mode)) {
        throw new Error('Brotli not supported in this Node runtime');
      }
      const stream =
        mode === 'compress'
          ? createBrotliCompress(
              options?.quality !== undefined
                ? { params: { [constants.BROTLI_PARAM_QUALITY]: options.quality } }
                : undefined
            )
          : createBrotliDecompress();
      return toWebTransform(stream, signal);
    }
    case 'zstd': {
      if (!supports('zstd', mode)) {
        throw new Error('Zstandard not supported in this Node runtime');
      }
      const params =
        options?.level !== undefined
          ? { params: { [constants.ZSTD_c_compressionLevel]: options.level } }
          : undefined;
      const stream =
        mode === 'compress' ? createZstdCompress(params) : createZstdDecompress();
      return toWebTransform(stream, signal);
    }
    case 'bzip2': {
      throw new Error('BZip2 not supported in node:zlib backend');
    }
    case 'xz': {
      throw new Error('XZ not supported in node:zlib backend');
    }
    default: {
      const exhaustive: never = algorithm;
      return exhaustive;
    }
  }
}

export const nodeBackend: {
  supports: typeof supports;
  create: typeof create;
} = {
  supports: supports,
  create: create
};
