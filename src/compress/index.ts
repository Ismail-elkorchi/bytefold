/** Public compression facade. */
export { getCompressionCapabilities } from './capabilities.js';
export { createCompressor, createDecompressor } from './transform.js';
/** Compression algorithm, options, capabilities, and safety-profile types. */
export type {
  CompressionAlgorithm,
  CompressionCapabilities,
  CompressorOptions,
  DecompressionLimits,
  DecompressorOptions,
  SafetyProfile
} from './types.js';
/** Compression backend and progress-event contract types. */
export type { CompressionBackend, CompressionProgressEvent } from './types.js';
/** Typed compression-domain error class. */
export { CompressionError } from './errors.js';
/** Stable compression error code union. */
export type { CompressionErrorCode } from './errors.js';
