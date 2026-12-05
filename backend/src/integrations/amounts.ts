import { ToolInputError } from './integration-tools.js';

/** Token amounts as people write them ("1.5") and as chains count them (base units). */

/** "1.5" USDC → 1500000n. Too many decimals, or not a positive amount: the agent's to fix. */
export function toUnits(amount: string, decimals: number): bigint {
  const units = parseUnits(amount, decimals);
  if (units === 0n) throw new ToolInputError('The amount must be above 0.');
  return units;
}

/** As toUnits, 0 included (a balance). */
export function parseUnits(amount: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match)
    throw new ToolInputError(
      `"${amount}" isn't an amount: write it like 5 or 0.01.`,
    );
  const [, whole, fraction = ''] = match;
  if (fraction.length > decimals)
    throw new ToolInputError(`Use at most ${decimals} decimal places.`);
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}

/** 1500000n with 6 decimals → "1.5". */
export function fromUnits(units: bigint, decimals: number): string {
  const text = units.toString().padStart(decimals + 1, '0');
  const whole = text.slice(0, text.length - decimals);
  const fraction = text.slice(text.length - decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** "2.555" with 2 decimals → 255n: extra decimals cut off, 0 allowed (a limit). */
export function unitsDown(amount: string, decimals: number): bigint {
  const [whole, fraction = ''] = amount.trim().split('.');
  const kept = fraction.slice(0, decimals);
  return parseUnits(kept ? `${whole}.${kept}` : whole, decimals);
}

/** An amount to 4 (or `digits`) significant digits, cut not rounded: "0.0004213", "2134". */
export function significant(
  units: bigint,
  decimals: number,
  digits = 4,
): string {
  const [whole, frac = ''] = fromUnits(units, decimals).split('.');
  if (whole !== '0') {
    const kept = frac
      .slice(0, Math.max(0, digits - whole.length))
      .replace(/0+$/, '');
    return kept ? `${whole}.${kept}` : whole;
  }
  const lead = frac.search(/[1-9]/);
  return lead < 0
    ? '0'
    : `0.${frac.slice(0, lead + digits).replace(/0+$/, '')}`;
}
