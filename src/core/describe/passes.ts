// Lines of the confirmation passes (04-REQ-76 points 2 and 4, D-64): which endpoints were slower
// than usual in the main pass and the result after each confirmation pass.
import type { Kind, RunReport } from '../types/index.ts';
import { countPhrase, listPhrase, was } from './text.ts';

export interface KeyRef {
  kind: Kind;
  key: string;
}

/**
 * Completed planned passes and confirmation passes with data (02-REQ-37, 16-REQ-13):
 * `passes.completed` of the report counts both.
 */
export function passCounts(passes: RunReport['passes']): { planned: number; confirmation: number } {
  const { planned, completed, failed } = passes;
  const done = planned - failed.filter((pass) => pass <= planned).length;
  return { planned: done, confirmation: Math.max(0, completed - done) };
}

/** Optional coloring of a part of the line: yellow "confirmed", dim "not confirmed". */
export type Paint = (text: string, style: 'yellow' | 'dim') => string;
const plain: Paint = (text) => text;

function counts(keys: readonly KeyRef[]): Partial<Record<Kind, number>> {
  const result: Partial<Record<Kind, number>> = {};
  for (const k of keys) result[k.kind] = (result[k.kind] ?? 0) + 1;
  return result;
}

/** "3 endpoints were slower than usual in the main pass (a, b and 1 more). Running …" */
export function confirmationStartText(
  keys: readonly KeyRef[],
  label: string,
  command: string,
): string {
  const c = counts(keys);
  return `${countPhrase(c)} ${was(c)} slower than usual in the main pass (${listPhrase(keys.map((k) => k.key))}). Running ${label} to rule out chance: ${command}`;
}

export interface ConfirmationResult {
  /** "confirmation 1 of 2". */
  label: string;
  /** Keys still exceeded after this pass. */
  still: readonly KeyRef[];
  /** Keys back to usual in this pass. */
  back: readonly KeyRef[];
  /** Keys without samples in this pass. */
  noData: readonly KeyRef[];
  /** The next pass with its command, or null after the last pass. */
  next: { label: string; command: string } | null;
  /** Passes of the run with confirmation: 3. */
  total: number;
}

/** The line after a confirmation pass (04-REQ-76 point 4). */
export function confirmationResultText(r: ConfirmationResult, paint: Paint = plain): string {
  const chance = paint('not confirmed (probably chance)', 'dim');
  const parts: string[] = [];
  if (r.next !== null && r.still.length > 0) {
    parts.push(
      `${countPhrase(counts(r.still))} still slower than usual (${listPhrase(r.still.map((k) => k.key))})`,
    );
    if (r.back.length > 0) parts.push(`${String(r.back.length)} back to usual (${chance})`);
    if (r.noData.length > 0) {
      parts.push(`${countPhrase(counts(r.noData))} had no samples (could not be confirmed)`);
    }
    return `${r.label}: ${parts.join('; ')}. Running ${r.next.label}: ${r.next.command}`;
  }
  const n = String(r.total);
  if (r.still.length > 0) {
    const confirmed = paint('confirmed in this run', 'yellow');
    const [first] = r.still;
    parts.push(
      r.still.length === 1 && first !== undefined
        ? `${first.key} was slower than usual in ${n} of ${n} passes (${confirmed})`
        : `${countPhrase(counts(r.still))} were slower than usual in ${n} of ${n} passes (${confirmed}): ${listPhrase(r.still.map((k) => k.key))}`,
    );
  } else if (r.noData.length === 0) {
    return `${r.label}: nothing was slower than usual again; the slowdowns of the main pass are ${chance}.`;
  }
  if (r.back.length > 0) parts.push(`${countPhrase(counts(r.back))} ${chance}`);
  if (r.noData.length > 0) {
    parts.push(`${countPhrase(counts(r.noData))} could not be confirmed (see the summary)`);
  }
  return `${r.label}: ${parts.join('; ')}.`;
}

/** "confirmation 1 of 2 produced no results (exit code 1): 2 endpoints could not be confirmed …" */
export function confirmationNoDataText(
  label: string,
  exitCode: number | null,
  keys: readonly KeyRef[],
): string {
  return `${label} produced no results (exit code ${String(exitCode)}): ${countPhrase(counts(keys))} could not be confirmed (see the summary).`;
}
