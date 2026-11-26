import Decimal from 'decimal.js';

/**
 * All monetary arithmetic in the portal goes through this module (decimal.js).
 * Native JS numbers are NEVER used for money. Values cross the DB boundary as strings
 * (Postgres numeric) and are only converted to numbers for chart rendering.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = Decimal;
export type MoneyInput = string | number | Decimal;

/** Storage precision: matches numeric(18,4) columns. */
export const STORAGE_DP = 4;
/** Payout / display precision for currencies with 2 decimals. */
export const PAYOUT_DP = 2;

export const dec = (v: MoneyInput | null | undefined): Dec => {
  if (v === null || v === undefined || v === '') return new D(0);
  const d = new D(v as never);
  if (!d.isFinite()) throw new Error(`Invalid monetary value: ${String(v)}`);
  return d;
};

export const round = (v: MoneyInput, dp = STORAGE_DP): Dec => dec(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
export const sum = (values: MoneyInput[]): Dec => values.reduce<Dec>((a, b) => a.plus(dec(b)), new D(0));
export const pct = (amount: MoneyInput, percent: MoneyInput): Dec => dec(amount).times(dec(percent)).div(100);
export const toStr = (v: MoneyInput, dp = STORAGE_DP): string => round(v, dp).toFixed(dp);

/** Percentage, safe against zero denominators (returns 0). */
export const safePercent = (numerator: MoneyInput, denominator: MoneyInput, dp = 4): Dec => {
  const den = dec(denominator);
  return den.isZero() ? new D(0) : dec(numerator).div(den).times(100).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
};

/**
 * Split `total` across weights so the parts add up EXACTLY to total (largest-remainder method).
 * Used for discount allocation across order items and for payout rounding.
 */
export function allocateProportionally(total: MoneyInput, weights: MoneyInput[], dp = STORAGE_DP): Dec[] {
  const t = round(total, dp);
  const w = weights.map(dec);
  const wSum = sum(w);
  if (w.length === 0) return [];
  if (wSum.isZero()) {
    // No basis to weigh on: split evenly.
    return allocateProportionally(t, w.map(() => 1), dp);
  }
  const unit = new D(10).pow(-dp);
  const raw = w.map((x) => t.times(x).div(wSum));
  const floored = raw.map((x) => x.toDecimalPlaces(dp, Decimal.ROUND_FLOOR));
  let remainder = t.minus(sum(floored));
  const order = raw
    .map((x, i) => ({ i, frac: x.minus(floored[i]) }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  const out = [...floored];
  let k = 0;
  while (remainder.greaterThan(0) && k < order.length * 2) {
    out[order[k % order.length].i] = out[order[k % order.length].i].plus(unit);
    remainder = remainder.minus(unit);
    k++;
  }
  return out;
}
