export type XzVliResult =
  | { status: 'complete'; value: bigint; offset: number }
  | { status: 'incomplete' }
  | { status: 'invalid' };

const XZ_STREAM_MAGIC = new Uint8Array([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);

export function readXzVli(buffer: Uint8Array, start: number, end: number): XzVliResult {
  const limit = Math.min(end, buffer.length);
  let value = 0n;
  for (let i = 0; i < 9; i += 1) {
    const offset = start + i;
    if (offset >= limit) return { status: 'incomplete' };
    const byte = buffer[offset]!;
    if (i > 0 && byte === 0x00) return { status: 'invalid' };
    value |= BigInt(byte & 0x7f) << BigInt(i * 7);
    if ((byte & 0x80) === 0) {
      return { status: 'complete', value, offset: offset + 1 };
    }
  }
  return { status: 'invalid' };
}

export function decodeLzma2DictionarySize(properties: number): number | null {
  if ((properties & 0xc0) !== 0 || properties > 40) return null;
  if (properties === 40) return 0xffffffff;
  const base = 2 | (properties & 1);
  const shift = (properties >> 1) + 11;
  return base * 2 ** shift;
}

export function isXzStream(data: Uint8Array): boolean {
  if (data.length < XZ_STREAM_MAGIC.length) return false;
  for (let i = 0; i < XZ_STREAM_MAGIC.length; i += 1) {
    if (data[i] !== XZ_STREAM_MAGIC[i]) return false;
  }
  return true;
}

export function readXzCheckType(data: Uint8Array): number | undefined {
  if (data.length < 12 || !isXzStream(data)) return undefined;
  const flags0 = data[6]!;
  const flags1 = data[7]!;
  if (flags0 !== 0x00 || (flags1 & 0xf0) !== 0) return undefined;
  return flags1 & 0x0f;
}

export function xzCheckSize(checkType: number): number {
  if (checkType === 0x00) return 0;
  if (checkType <= 0x03) return 4;
  if (checkType <= 0x06) return 8;
  if (checkType <= 0x09) return 16;
  if (checkType <= 0x0c) return 32;
  return 64;
}

export function isSupportedXzCheck(checkType: number): boolean {
  return checkType === 0x00 || checkType === 0x01 || checkType === 0x04 || checkType === 0x0a;
}

export function formatXzCheck(checkType: number): string {
  if (checkType === 0x00) return 'none';
  if (checkType === 0x01) return 'crc32';
  if (checkType === 0x04) return 'crc64';
  if (checkType === 0x0a) return 'sha256';
  return `0x${checkType.toString(16)}`;
}
