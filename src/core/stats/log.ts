// Natural logarithm and exponential built only from IEEE 754 operations (08-REQ-49, 08-REQ-27):
// Math.log and Math.exp are not used, so results are byte-identical in every engine. The order of
// operations is part of the contract: golden values depend on the last bit of each result.

/** ln 2 (P-13, 08-REQ-57). */
export const LN2 = 0.6931471805599453;
/** √2 and √½: bounds of the reduced argument of ln (P-13, 08-REQ-57). */
export const SQRT2 = 1.4142135623730951;
export const SQRT_HALF = 0.7071067811865476;
/** Durations below 1 ms are taken as 1 ms in L(x) (P-13, 08-REQ-49). */
export const LOG_FLOOR_MS = 1;

/** Terms of the series ln r = 2 · Σ u^(2j+1) / (2j + 1) (08-REQ-49). */
const LN_TERMS = 14;
/** Terms of the Horner scheme of exp (08-REQ-49). */
const EXP_TERMS = 20;
/** Largest |x| accepted by exp (08-REQ-49). */
const EXP_MAX_ARG = 700;

/**
 * Natural logarithm of a finite x > 0 (08-REQ-49): x = r · 2^e with r in [√½, √2), then 14 terms
 * of the atanh series in u = (r − 1) / (r + 1). Relative error ≤ 1e-14.
 */
export function ln(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) throw new RangeError(`ln: argument ${String(x)}`);
  let r = x;
  let e = 0;
  // Halving and doubling are exact in IEEE 754.
  while (r >= SQRT2) {
    r = r / 2;
    e = e + 1;
  }
  while (r < SQRT_HALF) {
    r = r * 2;
    e = e - 1;
  }
  const u = (r - 1) / (r + 1);
  const u2 = u * u;
  let p = u;
  let sum = 0;
  for (let j = 0; j < LN_TERMS; j++) {
    sum = sum + p / (2 * j + 1);
    p = p * u2;
  }
  return e * LN2 + 2 * sum;
}

/**
 * Exponential of x with |x| ≤ 700 (08-REQ-49): x = k · LN2 + r, 20-term Horner scheme
 * s = 1 + (r / j) · s for j = 20 … 1, then s · 2^k by |k| exact multiplications or divisions by 2.
 */
export function exp(x: number): number {
  if (!(Math.abs(x) <= EXP_MAX_ARG)) throw new RangeError(`exp: argument ${String(x)}`);
  const k = Math.round(x / LN2);
  const r = x - k * LN2;
  let s = 1;
  for (let j = EXP_TERMS; j >= 1; j--) s = 1 + (r / j) * s;
  if (k > 0) for (let i = 0; i < k; i++) s = s * 2;
  else for (let i = 0; i < -k; i++) s = s / 2;
  return s;
}

/** L(x) = ln(max(x, LOG_FLOOR_MS)): logarithm of a duration in ms (08-REQ-49). */
export function logMs(ms: number): number {
  return ln(Math.max(ms, LOG_FLOOR_MS));
}
