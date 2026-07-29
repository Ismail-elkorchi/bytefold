import type { ArchiveOpenOptions } from '../archive/types.js';
import {
  openArchive as openArchiveCore,
  openArchiveWithContext,
  type ArchivePreflightResourceInfo
} from '../archive/open.js';
import type { ArchiveInput, ArchiveReader } from '../archive/contracts.js';
import { CompressionError } from '../compress/errors.js';
import { ArchiveError } from '../archive/errors.js';
import { ZipError } from '../errors.js';
import { preflightXzIndexLimits } from '../compression/xzIndexPreflight.js';
import { HttpRandomAccess, type RandomAccess } from '../reader/RandomAccess.js';
import { mapHttpErrorToZipError, wrapRandomAccessForZip } from '../reader/httpZipErrors.js';
import { mapHttpErrorToArchiveError } from '../archive/httpArchiveErrors.js';
import { resolveXzDictionaryLimit, resolveXzPreflightLimits, shouldPreflightXz } from '../archive/xzPreflight.js';
import { isZipSignature, shouldPreflightZip } from '../archive/zipPreflight.js';
import { throwIfAborted } from '../abort.js';
import { readResponseBytes, resolveInputMaxBytes } from '../streams/response.js';
import {
  buildArchiveZipDetection as buildZipDetection,
  openArchiveZipFromRandomAccess as openZipFromRandomAccess,
  resolveArchiveHttpSnapshotPolicy,
  resolveArchiveZipHttpOptions as resolveZipHttpOptions
} from '../archive/runtimeZip.js';

type DenoFile = {
  close: () => void;
  read?: (buffer: Uint8Array) => Promise<number | null>;
  seek?: (offset: number, whence: number) => Promise<number>;
};
type DenoApi = {
  readFile: (path: string | URL) => Promise<Uint8Array>;
  open: (path: string | URL, options?: Record<string, unknown>) => Promise<DenoFile>;
  stat: (path: string | URL) => Promise<{ size: number }>;
  SeekMode: { Start: number };
};

const DenoGlobal = (globalThis as { Deno?: DenoApi }).Deno;

function requireDeno(): DenoApi {
  if (!DenoGlobal) {
    throw new Error('Deno global is not available in this runtime.');
  }
  return DenoGlobal;
}

class DenoFileRandomAccess implements RandomAccess {
  private readonly filePromise: Promise<DenoFile>;
  private readonly sizePromise: Promise<bigint>;
  private readonly deno: DenoApi;

  private constructor(path: string | URL) {
    const deno = requireDeno();
    this.deno = deno;
    this.filePromise = deno.open(path, { read: true });
    this.sizePromise = deno.stat(path).then((stat) => BigInt(stat.size));
  }

  static async fromPath(path: string | URL): Promise<DenoFileRandomAccess> {
    return new DenoFileRandomAccess(path);
  }

  async size(signal?: AbortSignal): Promise<bigint> {
    throwIfAborted(signal);
    const size = await this.sizePromise;
    throwIfAborted(signal);
    return size;
  }

  async read(offset: bigint, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    throwIfAborted(signal);
    const file = await this.filePromise;
    if (!file.seek || !file.read) {
      throw new Error('Deno file access is not available in this runtime.');
    }
    const position = Number(offset);
    if (!Number.isFinite(position)) {
      throw new RangeError('Offset exceeds safe integer range');
    }
    await file.seek(position, this.deno.SeekMode.Start);
    const buffer = new Uint8Array(length);
    const bytesRead = await file.read(buffer);
    throwIfAborted(signal);
    if (!bytesRead) return new Uint8Array(0);
    return buffer.subarray(0, bytesRead);
  }

  async close(): Promise<void> {
    const file = await this.filePromise;
    file.close();
  }
}

/** Open an archive input through Deno runtime facilities. */
export async function openArchive(input: ArchiveInput, options?: ArchiveOpenOptions): Promise<ArchiveReader> {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    return openArchiveCore(input, {
      ...options,
      ...(options?.inputKind ? {} : { inputKind: 'bytes' })
    });
  }
  if (isBlobInput(input)) {
    return openArchiveCore(input, {
      ...options,
      ...(options?.inputKind ? {} : { inputKind: 'blob' })
    });
  }
  if (typeof input === 'string' || input instanceof URL) {
    const remoteUrl = resolveRemoteArchiveUrl(input, options);
    const filename =
      options?.filename ??
      (remoteUrl
        ? inferFilenameFromUrl(remoteUrl.toString())
        : input instanceof URL
          ? input.pathname
          : input);
    const formatOption = options?.format ?? 'auto';
    if (remoteUrl) {
      const url = remoteUrl.toString();
      if (shouldPreflightZip(formatOption, filename)) {
        const detection = buildZipDetection(
          'url',
          formatOption === 'zip' ? 'forced' : 'filename'
        );
        const reader = wrapRandomAccessForZip(
          new HttpRandomAccess(url, resolveZipHttpOptions(options, { blockSize: 32 * 1024, maxBlocks: 4 }))
        );
        return openZipFromRandomAccess(reader, detection, options);
      }
      if (formatOption === 'auto') {
        const reader = wrapRandomAccessForZip(
          new HttpRandomAccess(url, resolveZipHttpOptions(options, { blockSize: 32 * 1024, maxBlocks: 4 }))
        );
        try {
          const signature = await reader.read(0n, 4, options?.signal);
          if (isZipSignature(signature)) {
            const detection = buildZipDetection('url', 'magic');
            return openZipFromRandomAccess(reader, detection, options);
          }
        } catch (err) {
          await reader.close().catch(() => {});
          const mapped = mapHttpErrorToZipError(err);
          if (!(mapped instanceof ZipError && mapped.code === 'ZIP_HTTP_RANGE_UNSUPPORTED')) {
            throw mapped;
          }
        }
        await reader.close();
      }
      const preflight = await preflightSeekableXzHttp(url, filename, options);
      const response = await fetch(url, options?.signal ? { signal: options.signal } : undefined);
      if (!response.ok) {
        throw new ArchiveError('ARCHIVE_BAD_HEADER', `Unexpected HTTP status ${response.status}`);
      }
      const maxBytes = resolveInputMaxBytes(options?.limits);
      const data = await readResponseBytes(response, {
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(maxBytes !== undefined ? { maxBytes } : {})
      });
      return openArchiveWithContext(
        data,
        {
          ...options,
          ...(options?.inputKind ? {} : { inputKind: 'url' }),
          ...(options?.filename ? {} : { filename })
        },
        preflight ? { preflight } : {}
      );
    }
    const filePath = input;
    if (shouldPreflightZip(formatOption, filename)) {
      const detection = buildZipDetection(
        input instanceof URL ? 'url' : 'file',
        formatOption === 'zip' ? 'forced' : 'filename'
      );
      const reader = await DenoFileRandomAccess.fromPath(filePath);
      return openZipFromRandomAccess(reader, detection, options);
    }
    if (formatOption === 'auto') {
      const reader = await DenoFileRandomAccess.fromPath(filePath);
      try {
        const signature = await reader.read(0n, 4, options?.signal);
        if (isZipSignature(signature)) {
          const detection = buildZipDetection(input instanceof URL ? 'url' : 'file', 'magic');
          return openZipFromRandomAccess(reader, detection, options);
        }
      } catch (err) {
        await reader.close().catch(() => {});
        throw err;
      }
      await reader.close();
    }
    const preflight = await preflightSeekableXzFile(filePath, filename, options);
    const data = new Uint8Array(await requireDeno().readFile(filePath));
    return openArchiveWithContext(
      data,
      {
        ...options,
        ...(options?.inputKind ? {} : { inputKind: input instanceof URL ? 'url' : 'file' }),
        ...(options?.filename ? {} : { filename })
      },
      preflight ? { preflight } : {}
    );
  }
  return openArchiveCore(input, {
    ...options,
    ...(options?.inputKind ? {} : { inputKind: 'stream' })
  });
}

function resolveRemoteArchiveUrl(value: string | URL, options?: ArchiveOpenOptions): URL | null {
  const url = typeof value === 'string' ? safeParseUrl(value) : value;
  if (!url) return null;
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:') {
    if (options?.url?.allowHttp) return url;
    throw new ArchiveError(
      'ARCHIVE_UNSUPPORTED_FEATURE',
      'HTTP URL inputs require { url: { allowHttp: true } } in the Deno adapter'
    );
  }
  return null;
}

function isBlobInput(input: unknown): input is Blob {
  return typeof Blob !== 'undefined' && input instanceof Blob;
}

function safeParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function inferFilenameFromUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.pathname || value;
  } catch {
    return value;
  }
}

async function preflightSeekableXzHttp(
  url: string,
  filename: string,
  options?: ArchiveOpenOptions
): Promise<ArchivePreflightResourceInfo | undefined> {
  if (!shouldPreflightXz(options?.format, filename)) return undefined;
  const limits = resolveXzPreflightLimits(options?.limits, options?.safetyProfile);
  const dictionaryLimit = resolveXzDictionaryLimit(options?.limits, options?.safetyProfile);
  const snapshotPolicy = resolveArchiveHttpSnapshotPolicy(options);
  const reader = new HttpRandomAccess(url, {
    cache: { blockSize: 32 * 1024, maxBlocks: 4 },
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(snapshotPolicy ? { snapshotPolicy } : {})
  });
  try {
    const size = await reader.size(options?.signal);
    const result = await preflightXzIndexLimits(reader, size, {
      maxIndexBytes: limits.maxIndexBytes,
      maxIndexRecords: limits.maxIndexRecords,
      maxDictionaryBytes: dictionaryLimit,
      maxPreflightBlockHeaders: limits.maxPreflightBlockHeaders,
      ...(options?.signal ? { signal: options.signal } : {})
    });
    if (result && !result.isWithinLimits) {
      throw buildXzPreflightError(result, limits, dictionaryLimit);
    }
    if (!result) return undefined;
    return buildXzPreflightInfo(result);
  } catch (err) {
    const mapped = mapHttpErrorToArchiveError(err, { algorithm: 'xz', feature: 'http-range', url });
    if (mapped !== err) throw mapped;
    throw mapped;
  } finally {
    await reader.close();
  }
}

async function preflightSeekableXzFile(
  path: string | URL,
  filename: string,
  options?: ArchiveOpenOptions
): Promise<ArchivePreflightResourceInfo | undefined> {
  if (!shouldPreflightXz(options?.format, filename)) return undefined;
  const limits = resolveXzPreflightLimits(options?.limits, options?.safetyProfile);
  const dictionaryLimit = resolveXzDictionaryLimit(options?.limits, options?.safetyProfile);
  const reader = await DenoFileRandomAccess.fromPath(path);
  try {
    const size = await reader.size(options?.signal);
    const result = await preflightXzIndexLimits(reader, size, {
      maxIndexBytes: limits.maxIndexBytes,
      maxIndexRecords: limits.maxIndexRecords,
      maxDictionaryBytes: dictionaryLimit,
      maxPreflightBlockHeaders: limits.maxPreflightBlockHeaders,
      ...(options?.signal ? { signal: options.signal } : {})
    });
    if (result && !result.isWithinLimits) {
      throw buildXzPreflightError(result, limits, dictionaryLimit);
    }
    if (!result) return undefined;
    return buildXzPreflightInfo(result);
  } finally {
    await reader.close();
  }
}

function buildXzPreflightInfo(result: {
  requiredDictionaryBytes?: number;
  requiredIndexRecords?: number;
  requiredIndexBytes?: number;
  isComplete?: boolean;
  requiredBlockHeaderCount?: number;
  blockHeaderLimit?: number;
}): ArchivePreflightResourceInfo {
  const info: ArchivePreflightResourceInfo = { algorithm: 'xz' };
  if (result.requiredDictionaryBytes !== undefined) {
    info.requiredDictionaryBytes = result.requiredDictionaryBytes;
  }
  if (result.requiredIndexRecords !== undefined) {
    info.requiredIndexRecords = result.requiredIndexRecords;
  }
  if (result.requiredIndexBytes !== undefined) {
    info.requiredIndexBytes = result.requiredIndexBytes;
  }
  if (result.isComplete !== undefined) {
    info.isComplete = result.isComplete;
  }
  if (result.requiredBlockHeaderCount !== undefined) {
    info.requiredBlockHeaderCount = result.requiredBlockHeaderCount;
  }
  if (result.blockHeaderLimit !== undefined) {
    info.blockHeaderLimit = result.blockHeaderLimit;
  }
  return info;
}

function buildXzPreflightError(
  result: { requiredIndexBytes?: number; requiredIndexRecords?: number; requiredDictionaryBytes?: number },
  limits: { maxIndexBytes: number; maxIndexRecords: number },
  dictionaryLimit: bigint
): CompressionError {
  if (result.requiredDictionaryBytes !== undefined && BigInt(result.requiredDictionaryBytes) > dictionaryLimit) {
    const context = {
      algorithm: 'xz',
      requiredDictionaryBytes: String(result.requiredDictionaryBytes),
      limitDictionaryBytes: dictionaryLimit.toString()
    };
    return new CompressionError(
      'COMPRESSION_RESOURCE_LIMIT',
      `XZ dictionary size ${result.requiredDictionaryBytes} exceeds limit`,
      { algorithm: 'xz', context }
    );
  }
  if (result.requiredIndexRecords !== undefined && result.requiredIndexRecords > limits.maxIndexRecords) {
    const context = {
      algorithm: 'xz',
      requiredIndexRecords: String(result.requiredIndexRecords),
      limitIndexRecords: String(limits.maxIndexRecords)
    };
    return new CompressionError(
      'COMPRESSION_RESOURCE_LIMIT',
      `XZ index record count ${result.requiredIndexRecords} exceeds limit`,
      { algorithm: 'xz', context }
    );
  }
  if (result.requiredIndexBytes !== undefined && result.requiredIndexBytes > limits.maxIndexBytes) {
    const context = {
      algorithm: 'xz',
      requiredIndexBytes: String(result.requiredIndexBytes),
      limitIndexBytes: String(limits.maxIndexBytes)
    };
    return new CompressionError('COMPRESSION_RESOURCE_LIMIT', `XZ index size ${result.requiredIndexBytes} exceeds limit`, {
      algorithm: 'xz',
      context
    });
  }
  return new CompressionError('COMPRESSION_RESOURCE_LIMIT', 'XZ index exceeds resource limits', {
    algorithm: 'xz',
    context: { algorithm: 'xz' }
  });
}
