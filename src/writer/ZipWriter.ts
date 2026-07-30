import { ZipError } from '../errors.js';
import { mergeSignals, throwIfAborted } from '../abort.js';
import { readableFromAsyncIterable, readableFromBytes } from '../streams/web.js';
import { WebWritableSink, type SeekableSink, type Sink } from './Sink.js';
import { writeEntry, type EntryWriteResult } from './entryWriter.js';
import { writeCentralDirectory } from './centralDirectoryWriter.js';
import { finalizeArchive } from './finalize.js';
import type { ZipEncryption, ZipWriterAddOptions, ZipWriterCloseOptions, ZipWriterOptions } from '../types.js';

/**
 * Write ZIP archives to a writable stream.
 *
 * @example
 * ```ts
 * import { ZipWriter } from "../../mod.ts";
 *
 * const writer = ZipWriter.toWritable(writable, { defaultMethod: 8 });
 * await writer.add("notes.txt", new TextEncoder().encode("hello"));
 * await writer.close();
 * ```
 */
export class ZipWriter {
  /**
   * Central-directory entry records accumulated for finalization.
   * @internal
   */
  private readonly entries: EntryWriteResult[] = [];
  /** Writer lifecycle state. @internal */
  private state: 'open' | 'closed' | 'aborted' = 'open';
  /**
   * Force Zip64 structures even when archive sizes would fit legacy ZIP.
   * @internal
   */
  private readonly forceZip64: boolean;
  /**
   * Compression method applied when callers omit `options.method`.
   * @internal
   */
  private readonly defaultMethod: number;
  /**
   * Whether local headers are patched in place for seekable sinks.
   * @internal
   */
  private readonly patchLocalHeaders: boolean;
  /**
   * Default encryption policy applied to entries written through this writer.
   * @internal
   */
  private readonly defaultEncryption: ZipEncryption;
  /**
   * Throttled progress callback configuration shared across entry writes.
   * @internal
   */
  private readonly progress:
    | {
        onProgress: (event: Parameters<NonNullable<ZipWriterOptions['onProgress']>>[0]) => void;
        progressIntervalMs?: number;
        progressChunkInterval?: number;
      }
    | undefined;
  /**
   * Writer-level abort signal merged into each add/close operation.
   * @internal
   */
  private readonly signal: AbortSignal | undefined;

  /** @internal */
  protected constructor(
    private readonly sink: Sink,
    options?: ZipWriterOptions
  ) {
    this.forceZip64 = options?.shouldForceZip64 ?? false;
    this.defaultMethod = options?.defaultMethod ?? 8;
    const seekableMode = options?.sinkSeekabilityPolicy ?? 'auto';
    const seekable = isSeekableSink(sink);
    if (seekableMode === 'on' && !seekable) {
      throw new ZipError('ZIP_SINK_NOT_SEEKABLE', 'Seekable mode requires a seekable sink');
    }
    this.patchLocalHeaders = seekableMode === 'on' ? true : seekableMode === 'off' ? false : seekable;
    this.defaultEncryption = normalizeEncryption(options?.encryption, options?.password);
    this.progress = options?.onProgress
      ? {
          onProgress: options.onProgress,
          ...(options.progressIntervalMs !== undefined ? { progressIntervalMs: options.progressIntervalMs } : {}),
          ...(options.progressChunkInterval !== undefined ? { progressChunkInterval: options.progressChunkInterval } : {})
        }
      : undefined;
    this.signal = options?.signal;
  }

  /** Create a ZIP writer that targets a WritableStream. */
  static toWritable(writable: WritableStream<Uint8Array>, options?: ZipWriterOptions): ZipWriter {
    const sink = new WebWritableSink(writable);
    return new ZipWriter(sink, options);
  }

  /** Add an entry to the ZIP archive. */
  async add(
    name: string,
    source: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
    options?: ZipWriterAddOptions & { declaredUncompressedSize?: bigint }
  ): Promise<void> {
    const signal = mergeSignals(this.signal, options?.signal);
    throwIfAborted(signal);
    if (this.state !== 'open') {
      throw new ZipError('ZIP_UNSUPPORTED_FEATURE', `Cannot add entries after writer ${this.state}`);
    }
    if (name.includes('\u0000')) {
      throw new ZipError('ZIP_UNSUPPORTED_FEATURE', 'Entry names must not contain NUL');
    }

    const resolved = await resolveSource(source, options?.mtime, signal);
    const method = options?.method ?? this.defaultMethod;
    const zip64Mode = options?.zip64 ?? 'auto';
    const mtime = resolved.mtime ?? new Date();
    const externalAttributes = options?.externalAttributes ?? (name.endsWith('/') ? 0x10 : 0);
    const declaredUncompressedSize = (options as { declaredUncompressedSize?: bigint } | undefined)
      ?.declaredUncompressedSize;

    const entryInput = {
      name,
      source: resolved.stream,
      method,
      mtime,
      comment: options?.comment,
      externalAttributes,
      zip64Mode,
      forceZip64: this.forceZip64,
      patchLocalHeader: this.patchLocalHeaders,
      encryption: resolveEncryption(options, this.defaultEncryption),
      ...(this.progress ? { progress: this.progress } : {}),
      ...(signal ? { signal } : {})
    } as const;
    const entry = await writeEntry(this.patchLocalHeaders ? (this.sink as SeekableSink) : this.sink, {
      ...entryInput,
      ...(declaredUncompressedSize !== undefined ? { declaredUncompressedSize } : {}),
      ...(resolved.sizeHint !== undefined ? { sizeHint: resolved.sizeHint } : {})
    });

    this.entries.push(entry);
  }

  /** Finalize and close the ZIP archive. */
  async close(comment?: string, options?: ZipWriterCloseOptions): Promise<void> {
    if (this.state !== 'open') return;
    const signal = mergeSignals(this.signal, options?.signal);
    throwIfAborted(signal);
    const cdInfo = await writeCentralDirectory(this.sink, this.entries, signal);
    const finalizeOptions: {
      entryCount: bigint;
      cdOffset: bigint;
      cdSize: bigint;
      forceZip64: boolean;
      hasZip64Entries: boolean;
      comment?: string;
    } = {
      entryCount: BigInt(this.entries.length),
      cdOffset: cdInfo.offset,
      cdSize: cdInfo.size,
      forceZip64: this.forceZip64,
      hasZip64Entries: this.entries.some((entry) => entry.zip64)
    };
    if (comment !== undefined) finalizeOptions.comment = comment;
    await finalizeArchive(this.sink, finalizeOptions, signal);
    throwIfAborted(signal);
    await this.sink.close();
    this.state = 'closed';
  }

  /** Abort without writing central-directory or end-of-archive records. */
  async abort(reason?: unknown): Promise<void> {
    if (this.state !== 'open') return;
    this.state = 'aborted';
    await this.sink.abort(reason);
  }

  /** Async dispose hook for using with `using` in supported runtimes. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

function isSeekableSink(sink: Sink): sink is SeekableSink {
  return typeof (sink as SeekableSink).writeAt === 'function';
}

async function resolveSource(
  source: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  mtime?: Date,
  signal?: AbortSignal
): Promise<{ stream: ReadableStream<Uint8Array>; sizeHint?: bigint; mtime?: Date }> {
  throwIfAborted(signal);
  if (source instanceof Uint8Array) {
    return mtime
      ? { stream: readableFromBytes(source), sizeHint: BigInt(source.length), mtime }
      : { stream: readableFromBytes(source), sizeHint: BigInt(source.length) };
  }
  if (source instanceof ArrayBuffer) {
    const view = new Uint8Array(source);
    return mtime
      ? { stream: readableFromBytes(view), sizeHint: BigInt(view.length), mtime }
      : { stream: readableFromBytes(view), sizeHint: BigInt(view.length) };
  }
  if (isReadableStream(source)) {
    return mtime ? { stream: source, mtime } : { stream: source };
  }
  return mtime ? { stream: readableFromAsyncIterable(source), mtime } : { stream: readableFromAsyncIterable(source) };
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return !!value && typeof (value as ReadableStream<Uint8Array>).getReader === 'function';
}

function resolveEncryption(options: ZipWriterAddOptions | undefined, fallback: ZipEncryption): ZipEncryption {
  if (options?.encryption) return normalizeEncryption(options.encryption);
  if (options?.password !== undefined) {
    return normalizeEncryption({ type: 'zipcrypto', password: options.password });
  }
  return fallback;
}

function normalizeEncryption(encryption?: ZipEncryption, password?: string): ZipEncryption {
  if (!encryption) {
    if (password !== undefined) {
      throw new ZipError('ZIP_UNSUPPORTED_ENCRYPTION', 'Encryption is not supported in this runtime');
    }
    return { type: 'none' };
  }
  if (encryption.type !== 'none') {
    throw new ZipError('ZIP_UNSUPPORTED_ENCRYPTION', 'Encryption is not supported in this runtime');
  }
  return { type: 'none' };
}
