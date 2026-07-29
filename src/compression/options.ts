import { CompressionError } from '../compress/errors.js';
import type {
  CompressionAlgorithm,
  CompressionBackend
} from '../compress/types.js';

export type CompressionTuningOptions = {
  algorithm: CompressionAlgorithm;
  level?: number;
  quality?: number;
};

const ZSTD_MIN_COMPRESSION_LEVEL = -131_072;
const ZSTD_MAX_COMPRESSION_LEVEL = 22;

export function validateCompressionTuning(
  options: CompressionTuningOptions,
  backend: CompressionBackend
): void {
  if (options.quality !== undefined) {
    if (
      !Number.isInteger(options.quality) ||
      options.quality < 0 ||
      options.quality > 11
    ) {
      throwInvalidTuning(
        options.algorithm,
        'quality',
        'quality must be an integer from 0 through 11'
      );
    }
    if (options.algorithm !== 'brotli') {
      throwInvalidTuning(options.algorithm, 'quality', 'quality is only valid for Brotli');
    }
  }
  if (options.level !== undefined) {
    if (!Number.isInteger(options.level)) {
      throwInvalidTuning(options.algorithm, 'level', 'level must be an integer');
    }
    if (options.algorithm === 'brotli') {
      throwInvalidTuning(options.algorithm, 'level', 'use quality to tune Brotli compression');
    }
    if (
      (options.algorithm === 'gzip' ||
        options.algorithm === 'deflate' ||
        options.algorithm === 'deflate-raw') &&
      (options.level < -1 || options.level > 9)
    ) {
      throwInvalidTuning(
        options.algorithm,
        'level',
        'level must be an integer from -1 through 9'
      );
    }
    if (
      options.algorithm === 'zstd' &&
      (options.level < ZSTD_MIN_COMPRESSION_LEVEL ||
        options.level > ZSTD_MAX_COMPRESSION_LEVEL)
    ) {
      throwInvalidTuning(
        options.algorithm,
        'level',
        `level must be an integer from ${ZSTD_MIN_COMPRESSION_LEVEL} through ${ZSTD_MAX_COMPRESSION_LEVEL}`
      );
    }
  }
  if (backend === 'web' && (options.level !== undefined || options.quality !== undefined)) {
    throwInvalidTuning(
      options.algorithm,
      options.quality !== undefined ? 'quality' : 'level',
      'the Web Compression Streams backend does not support compression tuning'
    );
  }
}

function throwInvalidTuning(
  algorithm: CompressionAlgorithm,
  option: string,
  message: string
): never {
  throw new CompressionError('COMPRESSION_INVALID_OPTIONS', message, {
    algorithm,
    context: { option }
  });
}
