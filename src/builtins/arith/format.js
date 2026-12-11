import { floatIsInteger, roundEven } from './binary.js';

// Find the first decimal place at which rounding in either direction stays
// within half a binary ulp. All three magnitudes share a decimal scale.
function shortest(mantissa, exponent) {
  const binaryPower = exponent - 1;
  const factor = binaryPower < 0 ? 5n ** BigInt(-binaryPower) : 1n << BigInt(binaryPower);
  const center = 2n * mantissa * factor;
  const even = (mantissa & 1n) === 0n;
  let place = center.toString().length - 1;
  let step = 10n ** BigInt(place);
  for (;;) {
    const down = center / step;
    const rest = center % step;
    const canRoundDown = rest < factor || (even && rest === factor);
    const canRoundUp = step - rest < factor || (even && step - rest === factor);
    if (canRoundDown || canRoundUp) {
      let coefficient = down;
      if (canRoundUp) coefficient = canRoundDown ? roundEven(down, rest, step) : down + 1n;
      const digits = coefficient.toString();
      const point = digits.length + place + Math.min(0, binaryPower);
      return { digits: digits.replace(/0+$/, ''), point };
    }
    place--;
    step /= 10n;
  }
}

function fixed(digits, point) {
  if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return digits.padEnd(point, '0');
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

function scientific(digits, exponent) {
  const coefficient = digits.length < 2 ? digits : `${digits[0]}.${digits.slice(1)}`;
  const sign = exponent < 0 ? '-' : '+';
  return `${coefficient}e${sign}${String(Math.abs(exponent)).padStart(2, '0')}`;
}

export function formatFloat(value) {
  const { negative, mantissa, exponent } = value;
  const sign = negative ? '-' : '';
  if (mantissa === 0n) return `${sign}0`;
  const { digits, point } = shortest(mantissa, exponent);
  const useExponent = !floatIsInteger(value) && (point <= -4 || point > 6);
  return sign + (useExponent ? scientific(digits, point - 1) : fixed(digits, point));
}
