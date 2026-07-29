import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ArchiveOpenOptions } from '../archive/types.js';
import {
  openArchive as openArchiveCore,
  openArchiveWithContext,
  type ArchivePreflightResourceInfo
} from '../archive/open.js';
import type { ArchiveInput, ArchiveReader } from '../archive/contracts.js';
import { CompressionError } from '../compress/errors.js';
import { readAllBytes } from '../streams/buffer.js';
import { toWebReadable } from '../streams/adapters.js';
import { throwIfResponseContentLengthExceedsLimit } from '../streams/response.js';
import { preflightXzIndexLimits } from '../compression/xzIndexPreflight.js';
import { HttpRandomAccess } from '../reader/RandomAccess.js';
import { mapHttpErrorToZipError, wrapRandomAccessForZip } from '../reader/httpZipErrors.js';
import { FileRandomAccess } from './zip/RandomAccess.js';
import { ArchiveError } from '../archive/errors.js';
import { mapHttpErrorToArchiveError } from '../archive/httpArchiveErrors.js';
import { ZipError } from '../errors.js';
import { resolveXzDictionaryLimit, resolveXzPreflightLimits, shouldPreflightXz } from '../archive/xzPreflight.js';
import { isZipSignature, shouldPreflightZip } from '../archive/zipPreflight.js';
import {
  buildArchiveZipDetection as buildZipDetection,
  openArchiveZipFromRandomAccess as openZipFromRandomAccess,
  resolveArchiveHttpSnapshotPolicy,
  resolveArchiveZipHttpOptions as resolveZipHttpOptions
} from '../archive/runtimeZip.js';

type RemoteArchiveUrl = {
  href: string;
  protocol: 'http:' | 'https:';
};

/** Open an archive input through Node runtime facilities. */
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
    const formatOption = options?.format ?? 'auto';
    if (remoteUrl) {
      const url = remoteUrl.href;
      const filename = options?.filename ?? inferFilenameFromUrl(url);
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
      const preflight = await preflightSeekableXz(url, filename, options);
      const data = await readHttpUrlBytes(remoteUrl, options);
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
    const filePath = typeof input === 'string' ? input : fileURLToPath(input);
    const filename = options?.filename ?? filePath;
    if (shouldPreflightZip(formatOption, filename)) {
      const detection = buildZipDetection(
        input instanceof URL ? 'url' : 'file',
        formatOption === 'zip' ? 'forced' : 'filename'
      );
      const reader = FileRandomAccess.fromPath(filePath);
      return openZipFromRandomAccess(reader, detection, options);
    }
    if (formatOption === 'auto') {
      const reader = FileRandomAccess.fromPath(filePath);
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
    const data = await readFileBytes(filePath, options);
    return openArchiveWithContext(
      data,
      {
        ...options,
        ...(options?.inputKind ? {} : { inputKind: input instanceof URL ? 'url' : 'file' }),
        ...(options?.filename ? {} : { filename: filePath })
      },
      preflight ? { preflight } : {}
    );
  }
  return openArchiveCore(input, {
    ...options,
    ...(options?.inputKind ? {} : { inputKind: 'stream' })
  });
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

function isExplicitRemoteArchiveString(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function toRemoteArchiveUrl(url: URL, options?: ArchiveOpenOptions): RemoteArchiveUrl | null {
  if (url.protocol === 'https:') return { href: url.href, protocol: 'https:' };
  if (url.protocol === 'http:') {
    if (options?.url?.allowHttp) return { href: url.href, protocol: 'http:' };
    throw new ArchiveError(
      'ARCHIVE_UNSUPPORTED_FEATURE',
      'HTTP URL inputs require { url: { allowHttp: true } } in the Node adapter'
    );
  }
  return null;
}

function resolveRemoteArchiveUrl(value: string | URL, options?: ArchiveOpenOptions): RemoteArchiveUrl | null {
  if (typeof value === 'string') {
    if (!isExplicitRemoteArchiveString(value)) return null;
    const parsed = safeParseUrl(value);
    if (!parsed) return null;
    return toRemoteArchiveUrl(parsed, options);
  }
  return toRemoteArchiveUrl(value, options);
}

function inferFilenameFromUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.pathname || value;
  } catch {
    return value;
  }
}

async function preflightSeekableXz(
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
  pathname: string,
  filename: string,
  options?: ArchiveOpenOptions
): Promise<ArchivePreflightResourceInfo | undefined> {
  if (!shouldPreflightXz(options?.format, filename)) return undefined;
  const limits = resolveXzPreflightLimits(options?.limits, options?.safetyProfile);
  const dictionaryLimit = resolveXzDictionaryLimit(options?.limits, options?.safetyProfile);
  const reader = FileRandomAccess.fromPath(pathname);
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

async function readHttpUrlBytes(remoteUrl: RemoteArchiveUrl, options?: ArchiveOpenOptions): Promise<Uint8Array> {
  const response = await fetch(remoteUrl.href, options?.signal ? { signal: options.signal } : undefined);
  if (!response.ok) {
    throw new ArchiveError('ARCHIVE_BAD_HEADER', `Unexpected HTTP status ${response.status}`);
  }
  return readResponseBytes(response, options);
}

function resolveInputReadOptions(options?: ArchiveOpenOptions): { signal?: AbortSignal; maxBytes?: bigint | number } {
  const readOptions: { signal?: AbortSignal; maxBytes?: bigint | number } = {};
  if (options?.signal) readOptions.signal = options.signal;
  const maxBytes = resolveInputMaxBytes(options);
  if (maxBytes !== undefined) readOptions.maxBytes = maxBytes;
  return readOptions;
}

function resolveInputMaxBytes(options?: ArchiveOpenOptions): bigint | number | undefined {
  if (options?.limits?.maxInputBytes !== undefined) {
    return options.limits.maxInputBytes;
  }
  if (options?.limits?.maxTotalDecompressedBytes !== undefined) {
    return options.limits.maxTotalDecompressedBytes;
  }
  if (options?.limits?.maxTotalUncompressedBytes !== undefined) {
    return options.limits.maxTotalUncompressedBytes;
  }
  return undefined;
}

async function readResponseBytes(response: Response, options?: ArchiveOpenOptions): Promise<Uint8Array> {
  const maxBytes = resolveInputMaxBytes(options);
  await throwIfResponseContentLengthExceedsLimit(response, maxBytes);
  const body = response.body;
  if (!body) return new Uint8Array(0);
  return readAllBytes(body, resolveInputReadOptions(options));
}

async function readFileBytes(filePath: string, options?: ArchiveOpenOptions): Promise<Uint8Array> {
  return readAllBytes(toWebReadable(createReadStream(filePath)), resolveInputReadOptions(options));
}
