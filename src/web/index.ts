import type { ArchiveOpenOptions } from '../archive/types.js';
import { openArchive as openArchiveCore, type ArchiveReader } from '../archive/index.js';
import type { ArchiveInput } from '../archive/contracts.js';
import { ArchiveError } from '../archive/errors.js';
import { readAllBytes } from '../streams/buffer.js';
import { throwIfResponseContentLengthExceedsLimit } from '../streams/response.js';

/** Open an archive input through Web runtime facilities. */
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
    const parsedUrl = input instanceof URL ? input : safeParseUrl(input);
    if (!parsedUrl) {
      throw new ArchiveError('ARCHIVE_UNSUPPORTED_FEATURE', 'Web adapter supports only HTTPS URL inputs');
    }
    const url = parsedUrl.toString();
    if (!url.toLowerCase().startsWith('https://')) {
      throw new ArchiveError('ARCHIVE_UNSUPPORTED_FEATURE', 'Web adapter supports only HTTPS URL inputs');
    }
    const response = await fetch(url, options?.signal ? { signal: options.signal } : undefined);
    if (!response.ok) {
      throw new ArchiveError('ARCHIVE_BAD_HEADER', `Unexpected HTTP status ${response.status}`);
    }
    const bytes = await readResponseBytes(response, options);
    const filename = options?.filename ?? inferFilenameFromUrl(parsedUrl);
    return openArchiveCore(bytes, {
      ...options,
      ...(options?.inputKind ? {} : { inputKind: 'url' }),
      ...(options?.filename ? {} : { filename })
    });
  }
  return openArchiveCore(input, {
    ...options,
    ...(options?.inputKind ? {} : { inputKind: 'stream' })
  });
}

function safeParseUrl(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

function inferFilenameFromUrl(url: URL): string {
  return url.pathname || url.toString();
}

function isBlobInput(input: unknown): input is Blob {
  return typeof Blob !== 'undefined' && input instanceof Blob;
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
  if (!body) {
    return new Uint8Array(0);
  }
  return readAllBytes(body, {
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {})
  });
}
