export function computeRatioLimitBytes(inputBytes: bigint, ratio: number): bigint {
  if (inputBytes === 0n) return 0n;
  const { numerator, denominator } = positiveNumberToFraction(ratio);
  return ceilDivide(inputBytes * numerator, denominator);
}

function positiveNumberToFraction(value: number): { numerator: bigint; denominator: bigint } {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/iu.exec(value.toString());
  if (!match) {
    throw new RangeError('Expected a positive finite number');
  }
  const fractionalPart = match[2] ?? '';
  const exponent = Number(match[3] ?? '0');
  let numerator = BigInt(`${match[1]!}${fractionalPart}`);
  const scaleExponent = fractionalPart.length - exponent;
  if (scaleExponent <= 0) {
    numerator *= 10n ** BigInt(-scaleExponent);
    return { numerator, denominator: 1n };
  }
  return { numerator, denominator: 10n ** BigInt(scaleExponent) };
}

function ceilDivide(dividend: bigint, divisor: bigint): bigint {
  return (dividend + divisor - 1n) / divisor;
}
