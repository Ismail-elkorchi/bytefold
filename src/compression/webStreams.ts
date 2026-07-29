import type { CompressionAlgorithm } from '../compress/types.js';

export type WebCompressionMode = 'compress' | 'decompress';

type WebCompressionStreamConstructor = new (
  format: string
) => ReadableWritablePair<Uint8Array, Uint8Array>;

function getConstructor(mode: WebCompressionMode): WebCompressionStreamConstructor | undefined {
  const candidate: unknown =
    mode === 'compress' ? globalThis.CompressionStream : globalThis.DecompressionStream;
  return isWebCompressionStreamConstructor(candidate) ? candidate : undefined;
}

function isWebCompressionStreamConstructor(
  value: unknown
): value is WebCompressionStreamConstructor {
  return typeof value === 'function';
}

export function createWebCompressionStream(
  algorithm: CompressionAlgorithm,
  mode: WebCompressionMode
): ReadableWritablePair<Uint8Array, Uint8Array> {
  const Constructor = getConstructor(mode);
  if (!Constructor) {
    throw new TypeError(`${mode} stream constructor is unavailable`);
  }
  return new Constructor(algorithm);
}

export function supportsWebCompressionStream(
  algorithm: CompressionAlgorithm,
  mode: WebCompressionMode
): boolean {
  try {
    createWebCompressionStream(algorithm, mode);
    return true;
  } catch {
    return false;
  }
}
