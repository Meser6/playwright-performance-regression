// Words and numbers of the plain-language texts (09-REQ-56, D-64): kinds as "endpoint" and "step",
// whole milliseconds, multiples with "×", shares in whole percent.
import { KINDS } from '../types/index.ts';
import type { Kind } from '../types/index.ts';

/** Marks keys and commands in a sentence as code; the console shows them as they are. */
export type Mark = (code: string) => string;
export const noMark: Mark = (code) => code;

/** "endpoint", "endpoints", "step", "steps" (09-REQ-56: no "key"). */
export function noun(kind: Kind, n: number): string {
  const word = kind === 'api' ? 'endpoint' : 'step';
  return n === 1 ? word : `${word}s`;
}

/** "3 endpoints and 1 step" (countPhrase of 09-REQ-56); kinds with 0 are left out. */
export function countPhrase(counts: Partial<Record<Kind, number>>): string {
  return KINDS.filter((kind) => (counts[kind] ?? 0) > 0)
    .map((kind) => `${String(counts[kind])} ${noun(kind, counts[kind] ?? 0)}`)
    .join(' and ');
}

/** Total of the counts of all kinds. */
export function total(counts: Partial<Record<Kind, number>>): number {
  return KINDS.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
}

/** "was" or "were" after a count phrase. */
export function was(counts: Partial<Record<Kind, number>> | number): string {
  return (typeof counts === 'number' ? counts : total(counts)) === 1 ? 'was' : 'were';
}

/** "a, b and c"; more than `max` items end with "and N more". */
export function listPhrase(items: readonly string[], max = 3, more = ''): string {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${String(rest)} more${more}`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1] ?? ''}`;
}

/** "5 passes", "1 pass"; a counted noun with "s". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** Whole milliseconds: "900 ms", also above 10,000 ms (09-REQ-56). */
export function ms(value: number): string {
  return `${String(Math.round(value))} ms`;
}

/** Multiple of a key: 1 decimal, 2 below ×1.5: "×4.5", "×1.34" (09-REQ-56). */
export function times(ratio: number): string {
  const digits = ratio < 1.5 ? 2 : 1;
  return `×${String(Number(ratio.toFixed(digits)))}`;
}

/** Environment multiple with 2 decimals as in the report: "×1.07", "×1.00" (09-REQ-56). */
export function envTimes(factor: number): string {
  return `×${factor.toFixed(2)}`;
}

/** A share in whole percent, "<1%" in (0; 0.5 %) (09-REQ-56). */
export function pct(share: number): string {
  if (share > 0 && share < 0.005) return '<1%';
  return `${String(Math.round(share * 100))}%`;
}
