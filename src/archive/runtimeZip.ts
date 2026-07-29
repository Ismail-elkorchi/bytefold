import { mergeSignals } from '../abort.js';
import type { RandomAccess } from '../reader/RandomAccess.js';
import { ZipReader } from '../reader/ZipReader.js';
import type { ZipReaderOptions } from '../types.js';
import {
  createZipArchiveReader,
  type ArchiveZipDetection
} from './open.js';
import type { ArchiveReader } from './contracts.js';
import type { ArchiveInputKind, ArchiveOpenOptions } from './types.js';
import {
  preflightZip,
  resolveZipPreflightLimits
} from './zipPreflight.js';

/** @internal Build consistent detection metadata across runtime adapters. */
export function buildArchiveZipDetection(
  inputKind: ArchiveInputKind,
  source: 'forced' | 'filename' | 'magic'
): ArchiveZipDetection {
  if (source === 'forced') {
    return { inputKind, confidence: 'high', notes: ['Format forced by options.format'] };
  }
  if (source === 'filename') {
    return { inputKind, confidence: 'medium', notes: ['Format inferred from filename'] };
  }
  return { inputKind, confidence: 'high', notes: ['Format inferred from magic bytes'] };
}

/** @internal Open a seekable ZIP input and adapt it to the archive facade. */
export async function openArchiveZipFromRandomAccess(
  reader: RandomAccess,
  detection: ArchiveZipDetection,
  options?: ArchiveOpenOptions
): Promise<ArchiveReader> {
  try {
    await preflightZip(reader, {
      strict: (options?.safetyProfile ?? 'strict') !== 'compatible',
      limits: resolveZipPreflightLimits(options?.limits, options?.safetyProfile),
      ...(options?.signal ? { signal: options.signal } : {})
    });
    const zipReader = await ZipReader.fromRandomAccess(reader, buildZipReaderOptions(options));
    return createZipArchiveReader(zipReader, detection, options);
  } catch (error) {
    await reader.close().catch(() => {});
    throw error;
  }
}

/** @internal Resolve HTTP random-access options from the public archive options. */
export function resolveArchiveZipHttpOptions(
  options?: ArchiveOpenOptions,
  defaults?: { blockSize: number; maxBlocks: number }
): {
  headers?: Record<string, string>;
  cache?: { blockSize?: number; maxBlocks?: number };
  signal?: AbortSignal;
  snapshotPolicy?: 'require-strong-etag' | 'best-effort';
} {
  const http = options?.zip?.http;
  const resolved: {
    headers?: Record<string, string>;
    cache?: { blockSize?: number; maxBlocks?: number };
    signal?: AbortSignal;
    snapshotPolicy?: 'require-strong-etag' | 'best-effort';
  } = {};
  if (http?.headers) resolved.headers = http.headers;
  const cache = { ...(defaults ?? {}), ...(http?.cache ?? {}) };
  if (Object.keys(cache).length > 0) resolved.cache = cache;
  const signal = mergeSignals(options?.signal, http?.signal);
  if (signal) resolved.signal = signal;
  if (http?.snapshotPolicy) resolved.snapshotPolicy = http.snapshotPolicy;
  return resolved;
}

/** @internal Resolve the remote resource consistency policy. */
export function resolveArchiveHttpSnapshotPolicy(
  options?: ArchiveOpenOptions
): 'require-strong-etag' | 'best-effort' | undefined {
  return options?.zip?.http?.snapshotPolicy;
}

function buildZipReaderOptions(options?: ArchiveOpenOptions): ZipReaderOptions {
  const zipOptions: ZipReaderOptions = { ...(options?.zip ?? {}) };
  if (options?.safetyProfile !== undefined) zipOptions.safetyProfile = options.safetyProfile;
  if (options?.limits !== undefined) zipOptions.limits = options.limits;
  if (options?.password !== undefined) zipOptions.password = options.password;
  return zipOptions;
}
