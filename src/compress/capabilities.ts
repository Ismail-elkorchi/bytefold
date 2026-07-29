import { supportsWebCompressionStream } from '../compression/webStreams.js';
import { CompressionError } from './errors.js';
import type {
  CompressionAlgorithm,
  CompressionCapabilities
} from './types.js';

type CompressionMode = 'compress' | 'decompress';
type CompressionCapability =
  CompressionCapabilities['algorithms'][CompressionAlgorithm];

const RUNTIME = detectRuntime();
const WEB_PROBES: WebProbeResults | null =
  RUNTIME === 'bun' || RUNTIME === 'deno' || RUNTIME === 'web' ? probeWebCompression() : null;

/** Inspect compression support in the current runtime. */
export function getCompressionCapabilities(): CompressionCapabilities {
  const limitations: string[] = [];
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
    if (algorithm === 'bzip2' || algorithm === 'xz') continue;
    if (RUNTIME === 'node') {
      const nodeSupport = probeNodeCompression(algorithm);
      if (nodeSupport?.canCompress || nodeSupport?.canDecompress) {
        algorithms[algorithm] = { ...nodeSupport, backend: 'node-zlib' };
        continue;
      }
    }
    const webSupport = WEB_PROBES?.[algorithm];
    if (webSupport?.canCompress || webSupport?.canDecompress) {
      algorithms[algorithm] = webSupport;
    }
  }

  if (RUNTIME !== 'node' && WEB_PROBES?.note) {
    limitations.push(WEB_PROBES.note);
  }

  return { runtime: RUNTIME, algorithms, limitations };
}

/** @internal Return a capability or throw the public unsupported-algorithm error. */
export function requireCompressionCapability(
  algorithm: CompressionAlgorithm,
  mode: CompressionMode
): CompressionCapability {
  const capability = getCompressionCapabilities().algorithms[algorithm];
  if (!capability || (mode === 'compress' ? !capability.canCompress : !capability.canDecompress)) {
    throw new CompressionError(
      'COMPRESSION_UNSUPPORTED_ALGORITHM',
      `Compression algorithm ${String(algorithm)} is not supported in this runtime`,
      { algorithm: String(algorithm) }
    );
  }
  return capability;
}

function detectRuntime(): CompressionCapabilities['runtime'] {
  if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') return 'bun';
  if (typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined') return 'deno';
  if (typeof process !== 'undefined' && !!process.versions?.node) return 'node';
  if (typeof CompressionStream !== 'undefined' || typeof DecompressionStream !== 'undefined') return 'web';
  return 'unknown';
}

type WebProbe = {
  canCompress: boolean;
  canDecompress: boolean;
  backend: 'web' | 'none';
};
type WebProbeResults = Record<CompressionAlgorithm, WebProbe> & { note?: string };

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
  if (!hasCompressionStream) notes.push('CompressionStream constructor not available in this runtime');
  if (!hasDecompressionStream) notes.push('DecompressionStream constructor not available in this runtime');

  const algorithms: CompressionAlgorithm[] = ['gzip', 'deflate', 'deflate-raw', 'brotli', 'zstd'];
  for (const algorithm of algorithms) {
    const canCompress =
      hasCompressionStream && supportsWebCompressionStream(algorithm, 'compress');
    const canDecompress =
      hasDecompressionStream && supportsWebCompressionStream(algorithm, 'decompress');
    results[algorithm] = {
      canCompress,
      canDecompress,
      backend: canCompress || canDecompress ? 'web' : 'none'
    };
  }
  if (notes.length > 0) results.note = notes.join('; ');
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
