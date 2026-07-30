import { ArchiveError } from './errors.js';
import type {
  ArchiveWriter,
  ArchiveWriterFormat,
  ArchiveWriterOptions
} from './contracts.js';
import { createCompressTransform } from '../compression/streams.js';
import { getCompressionCapabilities } from '../compress/index.js';
import { CompressionError } from '../compress/errors.js';
import type { CompressionAlgorithm } from '../compress/types.js';
import { ZipWriter } from '../writer/ZipWriter.js';
import { TarWriter } from '../tar/TarWriter.js';

/**
 * Create an archive writer for a supported output format.
 *
 * @example
 * ```ts
 * import { createArchiveWriter } from "../../mod.ts";
 *
 * const writer = createArchiveWriter("zip", writable);
 * try {
 *   await writer.add("hello.txt", new TextEncoder().encode("hello"));
 *   await writer.close();
 * } catch (error) {
 *   await writer.abort(error);
 *   throw error;
 * }
 * ```
 */
export function createArchiveWriter<Format extends ArchiveWriterFormat>(
  format: Format,
  writable: WritableStream<Uint8Array>,
  options?: ArchiveWriterOptions<Format>
): ArchiveWriter<Format>;
export function createArchiveWriter(
  format: ArchiveWriterFormat,
  writable: WritableStream<Uint8Array>,
  options?: ArchiveWriterOptions
):
  | ArchiveWriter<'zip'>
  | ArchiveWriter<'tar'>
  | ArchiveWriter<'tgz' | 'tar.gz'>
  | ArchiveWriter<'tar.zst'>
  | ArchiveWriter<'tar.br'> {
  if (format === 'zip') {
    return createZipArchiveWriter(writable, options);
  }
  if (format === 'tar') {
    return createTarArchiveWriter(writable, options);
  }
  if (format === 'tgz' || format === 'tar.gz') {
    ensureCompressionWriteSupported('gzip');
    return createCompressedTarWriter(format, 'gzip', writable, options);
  }
  if (format === 'tar.zst') {
    ensureCompressionWriteSupported('zstd');
    return createCompressedTarWriter(format, 'zstd', writable, options);
  }
  if (format === 'tar.br') {
    ensureCompressionWriteSupported('brotli');
    return createCompressedTarWriter(format, 'brotli', writable, options);
  }
  throw new ArchiveError('ARCHIVE_UNSUPPORTED_FORMAT', `Unsupported writer format: ${String(format)}`);
}

function createZipArchiveWriter(
  writable: WritableStream<Uint8Array>,
  options?: ArchiveWriterOptions
): ArchiveWriter<'zip'> {
  const writer = ZipWriter.toWritable(writable, options);
  return {
    format: 'zip',
    add: (name, source, addOptions) => writer.add(name, source, addOptions),
    abort: (reason) => writer.abort(reason),
    close: () => writer.close()
  };
}

function createTarArchiveWriter(
  writable: WritableStream<Uint8Array>,
  options?: ArchiveWriterOptions
): ArchiveWriter<'tar'> {
  const writer = TarWriter.toWritable(writable, options);
  return {
    format: 'tar',
    add: (name, source, addOptions) => writer.add(name, source, addOptions),
    abort: (reason) => writer.abort(reason),
    close: () => writer.close()
  };
}

function ensureCompressionWriteSupported(algorithm: CompressionAlgorithm): void {
  const support = getCompressionCapabilities().algorithms[algorithm];
  if (!support.canCompress) {
    throw new CompressionError(
      'COMPRESSION_UNSUPPORTED_ALGORITHM',
      `Compression algorithm ${algorithm} is not supported in this runtime`,
      { algorithm }
    );
  }
}

type CompressedTarFormat = 'tgz' | 'tar.gz' | 'tar.zst' | 'tar.br';

function createCompressedTarWriter<Format extends CompressedTarFormat>(
  format: Format,
  algorithm: CompressionAlgorithm,
  writable: WritableStream<Uint8Array>,
  options?: ArchiveWriterOptions
): ArchiveWriter<Format> {
  let state: 'open' | 'closed' | 'aborted' = 'open';
  let initialization:
    | Promise<{ writer: TarWriter; pipe: Promise<void> }>
    | undefined;

  const initialize = () => {
    initialization ??= (async () => {
      const transform = await createCompressTransform({
        algorithm,
        ...(options?.signal ? { signal: options.signal } : {}),
        ...(options?.compression?.level !== undefined ? { level: options.compression.level } : {}),
        ...(options?.compression?.quality !== undefined ? { quality: options.compression.quality } : {})
      });
      const pipe = transform.readable.pipeTo(writable, {
        ...(options?.signal ? { signal: options.signal } : {})
      });
      const writer = TarWriter.toWritable(transform.writable, options);
      return { writer, pipe };
    })();
    return initialization;
  };

  return {
    format,
    add: async (name, source, addOptions) => {
      if (state !== 'open') {
        throw new ArchiveError(
          'ARCHIVE_UNSUPPORTED_FEATURE',
          `Cannot add entries after writer ${state}`
        );
      }
      const { writer } = await initialize();
      await writer.add(name, source, addOptions);
    },
    abort: async (reason) => {
      if (state !== 'open') return;
      state = 'aborted';
      if (!initialization) {
        await writable.abort(reason);
        return;
      }

      let initialized: { writer: TarWriter; pipe: Promise<void> };
      try {
        initialized = await initialization;
      } catch {
        await writable.abort(reason);
        return;
      }

      await initialized.writer.abort(reason);
      await initialized.pipe.catch((error: unknown) => {
        if (error !== reason) throw error;
      });
    },
    close: async () => {
      if (state !== 'open') return;
      const { writer, pipe } = await initialize();
      await writer.close();
      await pipe;
      state = 'closed';
    }
  };
}
