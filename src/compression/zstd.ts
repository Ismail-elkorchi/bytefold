import { throwIfAborted } from '../abort.js';
import { CompressionError } from '../compress/errors.js';
import { emitStable } from '../streams/emit.js';

const STANDARD_FRAME_MAGIC = 0xfd2fb528;
const SKIPPABLE_FRAME_MAGIC_MASK = 0xfffffff0;
const SKIPPABLE_FRAME_MAGIC = 0x184d2a50;
const DICTIONARY_ID_SIZES = [0, 1, 2, 4] as const;
const FRAME_CONTENT_SIZE_SIZES = [0, 2, 4, 8] as const;

type ZstdDecoderFactory = () => ReadableWritablePair<Uint8Array, Uint8Array>;

type ParserState =
  | 'magic'
  | 'skippable-size'
  | 'skippable-payload'
  | 'frame-descriptor'
  | 'frame-header'
  | 'block-header'
  | 'block-payload'
  | 'checksum';

/** Return whether complete input begins with a standard or skippable Zstandard frame. */
export function isZstdStream(data: Uint8Array): boolean {
  let offset = 0;
  let sawSkippableFrame = false;
  while (offset + 4 <= data.length) {
    const magic = readUint32LE(data.subarray(offset, offset + 4));
    if (magic === STANDARD_FRAME_MAGIC) return true;
    if ((magic & SKIPPABLE_FRAME_MAGIC_MASK) !== SKIPPABLE_FRAME_MAGIC) return false;
    if (offset + 8 > data.length) return false;
    const size = readUint32LE(data.subarray(offset + 4, offset + 8));
    const nextOffset = offset + 8 + size;
    if (!Number.isSafeInteger(nextOffset) || nextOffset > data.length) return false;
    sawSkippableFrame = true;
    offset = nextOffset;
  }
  return sawSkippableFrame && offset === data.length;
}

/**
 * Decode a complete Zstandard stream, including concatenated standard frames and
 * skippable frames. Some native streaming decoders stop after the first frame,
 * so framing is handled here and each standard frame gets a fresh decoder.
 */
export function createZstdDecompressStream(
  createDecoder: ZstdDecoderFactory,
  signal?: AbortSignal
): ReadableWritablePair<Uint8Array, Uint8Array> {
  let decoder: ZstdStreamDecoder | undefined;
  return new TransformStream<Uint8Array, Uint8Array>({
    start(controller) {
      decoder = new ZstdStreamDecoder(createDecoder, controller, signal);
    },
    async transform(chunk) {
      if (signal) throwIfAborted(signal);
      await decoder!.push(chunk);
    },
    async flush() {
      if (signal) throwIfAborted(signal);
      await decoder!.finish();
    }
  });
}

class ZstdStreamDecoder {
  private state: ParserState = 'magic';
  private readonly scratch = new Uint8Array(4);
  private scratchLength = 0;
  private remaining = 0;
  private checksumPresent = false;
  private lastBlock = false;
  private sawFrame = false;
  private frameWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  private frameDrain: Promise<void> | undefined;
  private frameDrainFailure: unknown;
  private hasFrameDrainFailure = false;
  private signalListener: (() => void) | undefined;
  private abortPromise: Promise<void> | undefined;

  constructor(
    private readonly createDecoder: ZstdDecoderFactory,
    private readonly controller: TransformStreamDefaultController<Uint8Array>,
    private readonly signal?: AbortSignal
  ) {
    if (signal && !signal.aborted) {
      this.signalListener = () => {
        void this.abort(signal.reason);
      };
      signal.addEventListener('abort', this.signalListener, { once: true });
    }
  }

  async push(chunk: Uint8Array): Promise<void> {
    if (this.signal) throwIfAborted(this.signal);
    let offset = 0;
    try {
      while (offset < chunk.length) {
        if (this.signal) throwIfAborted(this.signal);
        switch (this.state) {
          case 'magic': {
            offset = await this.readMagic(chunk, offset);
            break;
          }
          case 'skippable-size': {
            offset = this.readSkippableSize(chunk, offset);
            break;
          }
          case 'skippable-payload': {
            const consumed = Math.min(this.remaining, chunk.length - offset);
            offset += consumed;
            this.remaining -= consumed;
            if (this.remaining === 0) this.state = 'magic';
            break;
          }
          case 'frame-descriptor': {
            const descriptor = chunk[offset++]!;
            await this.writeToFrame(chunk.subarray(offset - 1, offset));
            this.readFrameDescriptor(descriptor);
            break;
          }
          case 'frame-header': {
            const consumed = Math.min(this.remaining, chunk.length - offset);
            await this.writeToFrame(chunk.subarray(offset, offset + consumed));
            offset += consumed;
            this.remaining -= consumed;
            if (this.remaining === 0) this.state = 'block-header';
            break;
          }
          case 'block-header': {
            const before = offset;
            offset = this.readScratch(chunk, offset, 3);
            if (offset > before) {
              await this.writeToFrame(chunk.subarray(before, offset));
            }
            if (this.scratchLength === 3) {
              await this.readBlockHeader();
            }
            break;
          }
          case 'block-payload': {
            const consumed = Math.min(this.remaining, chunk.length - offset);
            await this.writeToFrame(chunk.subarray(offset, offset + consumed));
            offset += consumed;
            this.remaining -= consumed;
            if (this.remaining === 0) await this.finishBlock();
            break;
          }
          case 'checksum': {
            const consumed = Math.min(this.remaining, chunk.length - offset);
            await this.writeToFrame(chunk.subarray(offset, offset + consumed));
            offset += consumed;
            this.remaining -= consumed;
            if (this.remaining === 0) await this.finishStandardFrame();
            break;
          }
        }
      }
    } catch (error) {
      await this.abort(error);
      throw error;
    }
  }

  async finish(): Promise<void> {
    if (this.signal) throwIfAborted(this.signal);
    if (this.state !== 'magic' || this.scratchLength !== 0) {
      const error = badData('Truncated Zstandard frame');
      await this.abort(error);
      throw error;
    }
    if (!this.sawFrame) {
      const error = badData('Missing Zstandard frame');
      await this.abort(error);
      throw error;
    }
    this.removeSignalListener();
  }

  async abort(reason: unknown): Promise<void> {
    this.removeSignalListener();
    this.abortPromise ??= this.abortFrame(reason);
    await this.abortPromise;
  }

  private async abortFrame(reason: unknown): Promise<void> {
    const writer = this.frameWriter;
    const drain = this.frameDrain;
    this.frameWriter = undefined;
    this.frameDrain = undefined;
    if (writer) {
      try {
        await writer.abort(reason);
      } catch {
        // Preserve the original parser, cancellation, or backend error.
      } finally {
        writer.releaseLock();
      }
    }
    if (drain) {
      await drain;
    }
  }

  private async readMagic(chunk: Uint8Array, offset: number): Promise<number> {
    offset = this.readScratch(chunk, offset, 4);
    if (this.scratchLength !== 4) return offset;

    const magic = readUint32LE(this.scratch);
    if (magic === STANDARD_FRAME_MAGIC) {
      await this.startStandardFrame();
      this.state = 'frame-descriptor';
    } else if ((magic & SKIPPABLE_FRAME_MAGIC_MASK) === SKIPPABLE_FRAME_MAGIC) {
      this.sawFrame = true;
      this.state = 'skippable-size';
    } else {
      throw badData('Invalid Zstandard frame magic');
    }
    this.scratchLength = 0;
    return offset;
  }

  private readSkippableSize(chunk: Uint8Array, offset: number): number {
    offset = this.readScratch(chunk, offset, 4);
    if (this.scratchLength !== 4) return offset;
    this.remaining = readUint32LE(this.scratch);
    this.scratchLength = 0;
    this.state = this.remaining === 0 ? 'magic' : 'skippable-payload';
    return offset;
  }

  private readFrameDescriptor(descriptor: number): void {
    if ((descriptor & 0x08) !== 0) {
      throw badData('Zstandard frame header uses the reserved bit');
    }
    const frameContentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const dictionaryIdFlag = descriptor & 0x03;
    this.checksumPresent = (descriptor & 0x04) !== 0;

    const windowDescriptorSize = singleSegment ? 0 : 1;
    const dictionaryIdSize = DICTIONARY_ID_SIZES[dictionaryIdFlag]!;
    const frameContentSizeSize =
      frameContentSizeFlag === 0 && singleSegment
        ? 1
        : FRAME_CONTENT_SIZE_SIZES[frameContentSizeFlag]!;
    this.remaining = windowDescriptorSize + dictionaryIdSize + frameContentSizeSize;
    this.state = this.remaining === 0 ? 'block-header' : 'frame-header';
  }

  private async readBlockHeader(): Promise<void> {
    const header = this.scratch[0]! | (this.scratch[1]! << 8) | (this.scratch[2]! << 16);
    this.scratchLength = 0;
    this.lastBlock = (header & 1) !== 0;
    const blockType = (header >>> 1) & 0x03;
    const blockSize = header >>> 3;
    if (blockType === 3) {
      throw badData('Zstandard frame uses a reserved block type');
    }
    this.remaining = blockType === 1 ? 1 : blockSize;
    if (this.remaining === 0) {
      await this.finishBlock();
    } else {
      this.state = 'block-payload';
    }
  }

  private async finishBlock(): Promise<void> {
    if (!this.lastBlock) {
      this.state = 'block-header';
      return;
    }
    if (this.checksumPresent) {
      this.remaining = 4;
      this.state = 'checksum';
      return;
    }
    await this.finishStandardFrame();
  }

  private async startStandardFrame(): Promise<void> {
    let transform: ReadableWritablePair<Uint8Array, Uint8Array>;
    try {
      transform = this.createDecoder();
    } catch (cause) {
      throw badData('Unable to initialize the Zstandard decoder', cause);
    }
    this.frameWriter = transform.writable.getWriter();
    this.hasFrameDrainFailure = false;
    this.frameDrainFailure = undefined;
    this.frameDrain = this.drainFrame(transform.readable).catch((error: unknown) => {
      this.hasFrameDrainFailure = true;
      this.frameDrainFailure = error;
    });
    await this.writeToFrame(this.scratch.slice(0, 4));
  }

  private async finishStandardFrame(): Promise<void> {
    const writer = this.frameWriter;
    const drain = this.frameDrain;
    if (!writer || !drain) {
      throw badData('Zstandard decoder state is inconsistent');
    }
    this.frameWriter = undefined;
    this.frameDrain = undefined;

    let failure: unknown;
    try {
      await writer.close();
    } catch (error) {
      failure = error;
    } finally {
      writer.releaseLock();
    }
    try {
      await drain;
    } catch (error) {
      failure ??= error;
    }
    if (this.hasFrameDrainFailure) failure ??= this.frameDrainFailure;
    if (failure !== undefined) throw failure;

    this.sawFrame = true;
    this.state = 'magic';
    this.scratchLength = 0;
  }

  private async writeToFrame(chunk: Uint8Array): Promise<void> {
    if (chunk.length === 0) return;
    const writer = this.frameWriter;
    if (!writer) throw badData('Zstandard decoder state is inconsistent');
    await writer.write(chunk);
  }

  private async drainFrame(readable: ReadableStream<Uint8Array>): Promise<void> {
    const reader = readable.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        if (value) emitStable(this.controller, value);
      }
    } finally {
      reader.releaseLock();
    }
  }

  private readScratch(chunk: Uint8Array, offset: number, length: number): number {
    const consumed = Math.min(length - this.scratchLength, chunk.length - offset);
    this.scratch.set(chunk.subarray(offset, offset + consumed), this.scratchLength);
    this.scratchLength += consumed;
    return offset + consumed;
  }

  private removeSignalListener(): void {
    if (this.signal && this.signalListener) {
      this.signal.removeEventListener('abort', this.signalListener);
      this.signalListener = undefined;
    }
  }
}

function readUint32LE(data: Uint8Array): number {
  return (
    (data[0]! | (data[1]! << 8) | (data[2]! << 16) | (data[3]! << 24)) >>>
    0
  );
}

function badData(message: string, cause?: unknown): CompressionError {
  return new CompressionError('COMPRESSION_BAD_DATA', message, {
    algorithm: 'zstd',
    ...(cause !== undefined ? { cause } : {})
  });
}
