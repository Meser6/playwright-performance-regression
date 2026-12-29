// Description of a run in plain language (describeRun, 09-REQ-29, 09-REQ-58, 09-REQ-62, D-64):
// the reason of the verdict, the summary lines Checked/Confirmation/Environment, the comparison
// line of a thresholds run, the environment banner (09-REQ-69) and the sentence of Next:
// (09-REQ-32 rows 7 and 7a).
import { DEFAULT_CONFIG } from '../config/index.ts';
import { isInformational, worseConfirmation } from '../evaluate/confirmation.ts';
import type { ConfirmationStatus } from '../evaluate/confirmation.ts';
import { ENV_FACTOR_MIN_KEYS } from '../stats/baseline.ts';
import { KINDS, fastPart } from '../types/index.ts';
import type { Check, Kind, RunReport } from '../types/index.ts';
import { docsUrl, issueGroup } from './issues.ts';
import { isRate, isTime, unresolvedCause } from './key.ts';
import { measuredText } from './measured.ts';
import { notRunErrorCause, notRunSuffix } from './not-run.ts';
import {
  countPhrase,
  envTimes,
  listPhrase,
  ms,
  noMark,
  noun,
  plural,
  times,
  total,
  was,
} from './text.ts';
import type { Mark } from './text.ts';
import { aggregatesOf } from './rows.ts';

export type Verdict =
  | 'PASSED'
  | 'PASSED WITH WARNINGS'
  | 'FAILED'
  | 'ERROR'
  /** A measure-only run (20-REQ-09): no judgement. */
  | 'MEASURED'
  | 'NOTHING MEASURED';

export interface RunDescription {
  verdict: Verdict;
  /** Reason after the badge (09-REQ-29). */
  reason: string;
  /** Second line of the verdict while 1.x thresholds are used (09-REQ-55), without the command. */
  legacy: { label: string; text: string } | null;
  /** Summary lines of a test run (09-REQ-58), label without the colon. */
  lines: { label: 'Checked' | 'Confirmation' | 'Environment' | 'Measured'; text: string }[];
  /** "Compared with the previous thresholds:" of a thresholds run (09-REQ-62), without the label. */
  comparison: string | null;
  /** The banner under the verdict while everything is slower (09-REQ-69, D-77); else null. */
  environmentBanner: EnvironmentBanner | null;
}

export interface EnvironmentBanner {
  headline: string;
  body: string;
  docs: string | null;
}

/** The fixed sentence of the environment banner (09-REQ-69). */
export const ENVIRONMENT_BANNER_BODY =
  'This may be a regression of the whole application (for example a backend upgrade, new middleware or logging), not only a busier test environment. Endpoint limits are adjusted to the other endpoints and step limits only to the other steps, so steps that wait for many requests can still be reported as slower; then a slowdown of the whole application is more likely than chance. Check the load of the test environment and run again; if everything is still slower, look for a change that affects every request.';

type Counts = Partial<Record<Kind, number>>;
type KeyRow = {
  kind: Kind;
  key: string;
  checks: readonly Check[];
  /** The informational checks of the key (09-REQ-70). */
  info: (check: Check) => boolean;
};

function keyRows(report: Pick<RunReport, 'endpoints' | 'steps'>): KeyRow[] {
  return KINDS.flatMap((kind) =>
    Object.entries(aggregatesOf(report, kind)).map(([key, a]) => ({
      kind,
      key,
      checks: a.evaluation.checks,
      info: (check: Check) => isInformational(check, a.evaluation.baseline),
    })),
  );
}

/** Every failed check of the key is informational (09-REQ-70); false without failed checks. */
function infoOnly(row: KeyRow): boolean {
  const failed = row.checks.filter((c) => !c.passed);
  return failed.length > 0 && failed.every(row.info);
}

/** "; 2 endpoints slower than the approximate usual time from 1.x (information only)" (09-REQ-29). */
function infoSuffix(rows: readonly KeyRow[]): string {
  const counts: Counts = {};
  for (const row of rows) if (infoOnly(row)) add(counts, row.kind);
  return total(counts) === 0
    ? ''
    : `; ${countPhrase(counts)} slower than the approximate usual time from 1.x (information only)`;
}

/** The first unresolved time check of every key whose worst status is unresolved (09-REQ-50). */
function unresolvedChecks(
  rows: readonly KeyRow[],
): { kind: Kind; check: Extract<Check, { rule: 'median' | 'maxMedian' }> }[] {
  return rows.flatMap((row) => {
    if (keyStatus(row.checks) !== 'unresolved') return [];
    const check = row.checks.find(
      (c): c is Extract<Check, { rule: 'median' | 'maxMedian' }> =>
        isTime(c) && c.confirmation.status === 'unresolved',
    );
    return check === undefined ? [] : [{ kind: row.kind, check }];
  });
}

/** `; 1 endpoint could not be confirmed` of a FAILED verdict (09-REQ-72 point 5). */
function unresolvedSuffix(rows: readonly KeyRow[]): string {
  const counts: Counts = {};
  for (const { kind } of unresolvedChecks(rows)) add(counts, kind);
  return total(counts) === 0 ? '' : `; ${countPhrase(counts)} could not be confirmed`;
}

/** Worst confirmation status of the time checks of a key (09-REQ-50); null without them. */
function keyStatus(checks: readonly Check[]): ConfirmationStatus | null {
  let status: ConfirmationStatus | null = null;
  for (const c of checks) {
    if (!isTime(c)) continue;
    status =
      status === null ? c.confirmation.status : worseConfirmation(status, c.confirmation.status);
  }
  return status;
}

function add(counts: Counts, kind: Kind): void {
  counts[kind] = (counts[kind] ?? 0) + 1;
}

/**
 * Keys counted by kind: too slow (time) and with failing responses (09-REQ-29); `info: false`
 * leaves the informational checks out (09-REQ-70).
 */
function failingParts(rows: readonly KeyRow[], blocking: boolean, info = true): string[] {
  const slow: Counts = {};
  const failing: Counts = {};
  for (const row of rows) {
    const failed = row.checks.filter(
      (c) => !c.passed && (!blocking || c.blocking) && (info || !row.info(c)),
    );
    if (failed.length === 0) continue;
    add(failed.every(isRate) ? failing : slow, row.kind);
  }
  const parts: string[] = [];
  if (total(slow) > 0) parts.push(`${countPhrase(slow)} too slow`);
  for (const kind of KINDS) {
    const n = failing[kind] ?? 0;
    if (n > 0) {
      parts.push(
        `${countPhrase({ [kind]: n })} with ${kind === 'api' ? 'failing responses' : 'failed runs'}`,
      );
    }
  }
  return parts;
}

/** Causes of the ERROR verdict (09-REQ-29): run assessment errors by name, the rest counted. */
function errorCauses(report: Pick<RunReport, 'tests' | 'toolErrors'>): string[] {
  const t = report.tests;
  const named: Record<string, string> = {
    TESTS_FAILED_TOO_MANY: `too many failed tests (${String(t.unexpected)} of ${String(t.expected + t.unexpected + t.flaky)} executions)`,
    RUN_INCOMPLETE: 'the run did not complete',
    EVAL_CONFIRMATION_INCOMPLETE: 'slowdowns could not be confirmed',
  };
  const causes: string[] = [];
  let other = 0;
  for (const issue of report.toolErrors) {
    const cause =
      issue.code === 'TESTS_NOT_RUN' ? notRunErrorCause(issue.message) : named[issue.code];
    if (cause === undefined) other += 1;
    else if (!causes.includes(cause)) causes.push(cause);
  }
  if (other > 0) causes.push(plural(other, 'tool error'));
  return causes;
}

function verdictOf(report: RunReport, rows: readonly KeyRow[]): [Verdict, string] {
  const status = report.evaluation.status;
  if (report.toolErrors.length > 0 || status === 'error') {
    const causes = errorCauses(report);
    return [
      'ERROR',
      `${causes.length === 0 ? '' : `${causes.join(', ')}; `}the performance result is not trustworthy`,
    ];
  }
  if (report.mode === 'measure') {
    const measured: Counts = {};
    for (const row of rows) add(measured, row.kind);
    return rows.length === 0
      ? ['NOTHING MEASURED', 'no requests or steps were recorded']
      : [
          'MEASURED',
          `${countPhrase(measured)}; not compared with thresholds${notRunSuffix(report)}`,
        ];
  }
  const tolerance = report.config.gate?.tolerance ?? DEFAULT_CONFIG.gate.tolerance;
  const policy = tolerance === 0 ? '' : ` (gate.tolerance: ${String(tolerance)})`;
  if (report.mode === 'thresholds') {
    // The first thresholds run has no previous thresholds to compare with (D-85): its only time
    // limit is the default one (D-87).
    const first = report.thresholdFiles.every((f) => f.status === 'missing');
    const parts = failingParts(rows, false).map((p) =>
      p.replace('too slow', first ? 'over the default limit' : 'slower than usual'),
    );
    const what =
      parts.length > 0
        ? `${parts.join(', ')} ${first ? '(informational; no previous thresholds)' : 'compared with the previous thresholds (informational)'}`
        : first
          ? 'first thresholds run, nothing to compare with (informational)'
          : 'nothing slower than usual compared with the previous thresholds (informational)';
    return [status === 'passed' ? 'PASSED' : 'PASSED WITH WARNINGS', what];
  }
  const notRun = notRunSuffix(report);
  if (status === 'failed') {
    return [
      'FAILED',
      `${failingParts(rows, true).join(', ')}${policy}${unresolvedSuffix(rows)}${notRun}`,
    ];
  }
  if (status === 'warned') {
    return [
      'PASSED WITH WARNINGS',
      `${failingParts(rows, false, false).join(', ')}; none fails the run${policy}${infoSuffix(rows)}${notRun}`,
    ];
  }
  const checked: Counts = {};
  for (const kind of KINDS) {
    const c = report.evaluation.counts[kind];
    checked[kind] = c.fromFile + c.fromDefaults;
  }
  return [
    'PASSED',
    `${
      total(checked) === 0
        ? 'nothing was checked'
        : `nothing too slow or failing (${countPhrase(checked)} checked)${infoSuffix(rows)}`
    }${notRun}`,
  ];
}

/** "Checked:" of one kind (09-REQ-58). */
function checkedKind(report: RunReport, kind: Kind): string | null {
  const c = report.evaluation.counts[kind];
  if (c.keys === 0 && c.unseenThresholdEntries === 0) return null;
  const method = report.config.thresholds?.method;
  const parts: string[] = [];
  if (c.withBaseline > 0) {
    const inner: string[] = [];
    if (c.lowSensitivity > 0) {
      const factor =
        method?.lowSensitivityFactor ?? DEFAULT_CONFIG.thresholds.method.lowSensitivityFactor;
      const minChangeMs = method?.minChangeMs ?? DEFAULT_CONFIG.thresholds.method.minChangeMs;
      // Keys low only through minChangeMs (D-85).
      const fast = fastPart(c.lowSensitivityFast, factor, minChangeMs);
      inner.push(
        `${String(c.lowSensitivity)} ${c.lowSensitivity === 1 ? 'detects' : 'detect'} only a slowdown of ${times(factor)} or more${fast}`,
      );
    }
    if (c.approximate > 0) {
      inner.push(`${String(c.approximate)} approximate, from 1.x thresholds: information only`);
    }
    parts.push(
      `${String(c.withBaseline)} compared with ${c.withBaseline === 1 ? 'its' : 'their'} usual time${inner.length === 0 ? '' : ` (${inner.join('; ')})`}`,
    );
  }
  const limitsOnly = c.fromFile - c.withBaseline;
  if (limitsOnly > 0) {
    parts.push(
      `${String(limitsOnly)} checked against ${limitsOnly === 1 ? 'its' : 'their'} limits only`,
    );
  }
  if (c.fromDefaults > 0) {
    const limit =
      report.config.checks?.time?.median?.limit?.[kind] ??
      DEFAULT_CONFIG.checks.time.median.limit[kind];
    const warn =
      (report.config.gate?.defaultThresholds ?? DEFAULT_CONFIG.gate.defaultThresholds) === 'warn';
    parts.push(
      `${String(c.fromDefaults)} new with the default limit ${ms(limit)}${warn ? ' (warning only)' : ''}`,
    );
  }
  const unit = kind === 'step' ? 'runs' : 'responses';
  if (c.tooFewSamples > 0) parts.push(`${String(c.tooFewSamples)} not checked (too few ${unit})`);
  const other = c.notEvaluated - c.tooFewSamples;
  if (other > 0) {
    const invalid = Object.values(aggregatesOf(report, kind)).some(
      (a) => a.evaluation.reason === 'thresholds-error',
    );
    parts.push(
      `${String(other)} not checked (${invalid ? 'invalid thresholds file' : 'no rule is enabled'})`,
    );
  }
  if (c.unseenThresholdEntries > 0) {
    parts.push(
      `${plural(c.unseenThresholdEntries, 'thresholds-file entry', 'thresholds-file entries')} not seen in this run`,
    );
  }
  return `${plural(c.keys, noun(kind, 1), noun(kind, 2))}: ${parts.join(', ')}`;
}

/** The required passes of a confirmed check, else 1 + confirmation passes (09-REQ-49). */
function requiredOf(report: RunReport, rows: readonly KeyRow[]): number {
  for (const row of rows) {
    for (const c of row.checks) {
      if (isTime(c) && c.confirmation.status === 'confirmed') return c.confirmation.required;
    }
  }
  return 1 + report.evaluation.confirmation.maxPasses;
}

/** "Confirmation:" (09-REQ-58); null when no key had a time rule. */
function confirmationText(report: RunReport, rows: readonly KeyRow[]): string | null {
  const by: Partial<Record<ConfirmationStatus, Counts>> = {};
  let timed = false;
  const info: Counts = {};
  for (const row of rows) {
    const status = keyStatus(row.checks);
    if (status === null) continue;
    timed = true;
    // Exceeded only in informational checks of the main pass (09-REQ-70): not checked again.
    const exceeded = row.checks.filter(
      (c) => isTime(c) && c.confirmation.status !== 'not-exceeded',
    );
    const notAgain =
      status === 'single-pass' &&
      exceeded.every((c) => row.info(c) && isTime(c) && c.confirmation.status === 'single-pass');
    add(notAgain ? info : (by[status] ??= {}), row.kind);
  }
  if (!timed) return null;
  const exceeded: Counts = {};
  for (const [status, counts] of [...Object.entries(by), ['info', info] as const]) {
    if (status === 'not-exceeded') continue;
    for (const kind of KINDS) exceeded[kind] = (exceeded[kind] ?? 0) + (counts[kind] ?? 0);
  }
  const slower = `${countPhrase(exceeded)} ${was(exceeded)} slower than usual`;
  if (report.evaluation.confirmation.mode === 'off') {
    return total(exceeded) === 0
      ? 'off (run.confirm: false).'
      : `off (run.confirm: false): ${slower} in this single pass; this only warns.`;
  }
  if (total(exceeded) === 0) return 'not needed: nothing was slower than usual in the main pass.';
  const n = (status: ConfirmationStatus): number => total(by[status] ?? {});
  const required = requiredOf(report, rows);
  const parts: string[] = [];
  if (n('confirmed') > 0) {
    parts.push(
      `${String(n('confirmed'))} confirmed in this run (${String(required)} of ${String(required)} passes)`,
    );
  }
  if (n('not-confirmed') > 0) {
    parts.push(`${String(n('not-confirmed'))} not confirmed (probably chance)`);
  }
  if (n('unresolved') > 0) {
    parts.push(
      `${String(n('unresolved'))} could not be confirmed (${unresolvedCause(report, unresolvedChecks(rows))})`,
    );
  }
  if (n('single-pass') > 0) parts.push(`${String(n('single-pass'))} checked in the main pass only`);
  if (total(info) > 0) {
    parts.push(
      `${String(total(info))} not checked again (approximate usual time from 1.x, information only)`,
    );
  }
  return `${slower} in the main pass → ${parts.join(', ')}.`;
}

/** Why the environment of a kind was not measured (08-REQ-55). */
export function notMeasuredReason(kind: Kind): string {
  return `fewer than ${String(ENV_FACTOR_MIN_KEYS[kind])} ${noun(kind, 2)} with a usual time`;
}

/**
 * "Environment:" (09-REQ-58); null without keys with a usual time. After a merge, the slowest
 * shard; a kind without a factor in any shard takes the merged pass of the keys called in several
 * shards (17-REQ-29, D-85).
 */
function environmentText(report: RunReport): string | null {
  const merged = report.shards !== null;
  const shown: { kind: Kind; factor: number; applied: boolean; joined: boolean }[] = [];
  for (const kind of KINDS) {
    if (report.evaluation.counts[kind].withBaseline === 0) continue;
    const list = report.evaluation.environment.filter(
      (e) => e.kind === kind && e.pass === 1 && (e.shard !== null) === merged,
    );
    const applied = list.filter((e) => e.applied);
    const joined = merged
      ? report.evaluation.environment.find(
          (e) => e.kind === kind && e.pass === 1 && e.shard === null && e.applied,
        )
      : undefined;
    if (applied.length === 0 && joined !== undefined) {
      shown.push({ kind, factor: joined.factor, applied: true, joined: true });
      continue;
    }
    if (list.length === 0) continue;
    shown.push({
      kind,
      factor: Math.max(...(applied.length === 0 ? [1] : applied.map((e) => e.factor))),
      applied: applied.length > 0,
      joined: false,
    });
  }
  if (shown.length === 0) return null;
  const slowest = merged ? ' (slowest shard)' : '';
  if (shown.every((s) => !s.applied)) {
    const each = merged ? ' in each shard' : '';
    return `not measured (${notMeasuredReason(shown[0]?.kind ?? 'api')}${each}).`;
  }
  const [first] = shown;
  if (shown.length === 1 && first !== undefined) {
    const several = `${noun(first.kind, 2)} called in several shards`;
    if (first.factor === 1) {
      return first.joined
        ? `as fast as in the thresholds run (${envTimes(1)}, ${several}).`
        : `as fast as in the thresholds run (${envTimes(1)})${slowest}.`;
    }
    return first.joined
      ? `other ${noun(first.kind, 2)} ${envTimes(first.factor)} compared with the thresholds run (${several}; limits adjusted).`
      : `other ${noun(first.kind, 2)} ${envTimes(first.factor)}${slowest} compared with the thresholds run (limits adjusted).`;
  }
  // One kind with a factor, the other without: the kind with a factor first (D-87).
  const measured = shown.find((s) => s.applied);
  const missing = shown.find((s) => !s.applied);
  if (measured !== undefined && missing !== undefined) {
    const source = measured.joined ? ' (called in several shards)' : slowest;
    const each = merged ? ' in each shard' : '';
    return `${noun(measured.kind, 2)} ${envTimes(measured.factor)}${source} compared with the thresholds run; ${noun(missing.kind, 2)} not measured (${notMeasuredReason(missing.kind)}${each}).`;
  }
  const anyJoined = shown.some((s) => s.joined);
  const items = shown.map((s) => {
    const source = !anyJoined ? '' : s.joined ? ' (called in several shards)' : slowest;
    return `${noun(s.kind, 2)} ${envTimes(s.factor)}${source}`;
  });
  return `${items.join(', ')}${anyJoined ? '' : slowest} compared with the thresholds run.`;
}

/**
 * The environment banner (09-REQ-69): a test run whose EVAL_ENVIRONMENT_SLOW requires action, with
 * the factor of every slower kind without a 1.x file; after a merge the slowest shard (17-REQ-29).
 */
function environmentBanner(report: RunReport): EnvironmentBanner | null {
  const code = 'EVAL_ENVIRONMENT_SLOW';
  const warning = report.warnings.find((w) => w.code === code);
  if (report.mode !== 'test' || warning === undefined || issueGroup(warning, report) !== 'action') {
    return null;
  }
  const merged = report.shards !== null;
  const parts: string[] = [];
  for (const kind of KINDS) {
    if (report.thresholdFiles.some((f) => f.kind === kind && f.legacy !== null)) continue;
    const main = report.evaluation.environment.filter(
      (e) => e.kind === kind && e.pass === 1 && (e.shard !== null) === merged,
    );
    if (!main.some((e) => e.slow)) continue;
    parts.push(`${noun(kind, 2)} ${envTimes(Math.max(...main.map((e) => e.factor)))}`);
  }
  if (parts.length === 0) return null;
  return {
    headline: `Everything is slower than in the thresholds run: ${parts.join(', ')}${merged ? ' (slowest shard)' : ''}`,
    body: ENVIRONMENT_BANNER_BODY,
    docs: docsUrl(code, report.tool.version),
  };
}

/**
 * The warnings of the first screen (09-D-50): without EVAL_ENVIRONMENT_SLOW while the banner shows
 * it, so the console, summary.md, the Overview and junit.xml do not repeat it.
 */
export function firstScreen<T extends Pick<RunReport, 'warnings'>>(
  report: T,
  banner: EnvironmentBanner | null,
): T {
  return banner === null
    ? report
    : { ...report, warnings: report.warnings.filter((w) => w.code !== 'EVAL_ENVIRONMENT_SLOW') };
}

/** The comparison line of a thresholds run (09-REQ-62); null without previous entries. */
function comparisonText(report: RunReport, rows: readonly KeyRow[], mark: Mark): string | null {
  const previous = rows.some(
    (r) =>
      (aggregatesOf(report, r.kind)[r.key]?.evaluation.thresholdSource ?? 'default') === 'file',
  );
  if (!previous) return null;
  const isConfirmed = (c: Check): boolean => isTime(c) && c.confirmation.status === 'confirmed';
  // Keys confirmed only in informational checks are a part of their own (09-REQ-70).
  const confirmed = rows.filter((r) => r.checks.some((c) => isConfirmed(c) && !r.info(c)));
  const info: Counts = {};
  for (const row of rows) {
    if (!confirmed.includes(row) && row.checks.some(isConfirmed)) add(info, row.kind);
  }
  const n = total(info);
  const infoPart =
    n === 0
      ? ''
      : `${countPhrase(info)} ${was(info)} slower than ${n === 1 ? 'its' : 'their'} approximate usual time from 1.x (information only)`;
  if (confirmed.length === 0) {
    return n === 0
      ? 'nothing was slower than usual.'
      : `${infoPart}; a measurement run would not fail.`;
  }
  const counts: Counts = {};
  for (const row of confirmed) add(counts, row.kind);
  const required = requiredOf(report, rows);
  return `${countPhrase(counts)} ${was(counts)} slower than usual in ${String(required)} of ${String(required)} passes (${listPhrase(
    confirmed.map((r) => mark(r.key)),
    3,
    ' (see report)',
  )})${n === 0 ? '' : `; ${infoPart}`}; a measurement run would fail.`;
}

/** Plain-language description of the run (09-REQ-29, 09-REQ-58, 09-REQ-62). */
export function describeRun(report: RunReport, mark: Mark = noMark): RunDescription {
  const rows = keyRows(report);
  const [verdict, reason] = verdictOf(report, rows);
  const legacyFiles = report.thresholdFiles.filter((f) => f.legacy !== null);
  // Without approximate entries the 1.x limits are fixed and block (D-86).
  const approximate = legacyFiles.some((f) => (f.legacy?.approximate ?? 0) > 0);
  const legacy =
    report.warnings.some((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED') && legacyFiles.length > 0
      ? {
          label: 'Thresholds from 1.x',
          text: approximate
            ? 'compared with an approximate usual time for information only until you derive them again:'
            : 'compared with fixed limits, not with a usual time, until you derive them again:',
        }
      : null;
  const lines: RunDescription['lines'] = [];
  let comparison: string | null = null;
  if (report.mode === 'thresholds') {
    comparison = comparisonText(report, rows, mark);
  } else if (report.mode === 'measure') {
    if (rows.length > 0) lines.push({ label: 'Measured', text: measuredText(report) });
  } else if (report.mode === 'test') {
    const checked = KINDS.map((kind) => checkedKind(report, kind)).filter(
      (t): t is string => t !== null,
    );
    if (rows.length === 0) lines.push({ label: 'Checked', text: 'nothing was measured.' });
    else {
      lines.push({ label: 'Checked', text: `${checked.join(' · ')}.` });
      const confirmation = confirmationText(report, rows);
      if (confirmation !== null) lines.push({ label: 'Confirmation', text: confirmation });
      const environment = environmentText(report);
      if (environment !== null) lines.push({ label: 'Environment', text: environment });
    }
  }
  return {
    verdict,
    reason,
    legacy,
    lines,
    comparison,
    environmentBanner: environmentBanner(report),
  };
}

/**
 * The sentence of Next: for a failed test run (09-REQ-32 row 7) or slowdowns only in the main
 * pass (row 7a); null otherwise.
 */
export function nextSentence(
  report: Pick<RunReport, 'mode' | 'endpoints' | 'steps' | 'evaluation'>,
  thresholds: string,
  mark: Mark = noMark,
): string | null {
  if (report.mode !== 'test') return null;
  const rows = keyRows(report);
  const again = `derive thresholds again: ${mark(thresholds)}`;
  const subject = (list: readonly KeyRow[]): [string, boolean] => {
    if (list.length === 1 && list[0] !== undefined) return [mark(list[0].key), false];
    const counts: Counts = {};
    for (const row of list) add(counts, row.kind);
    return [countPhrase(counts), true];
  };
  if (report.evaluation.status === 'failed') {
    const blocking = (row: KeyRow): Check[] => row.checks.filter((c) => c.blocking);
    const timeRows = rows.filter((r) => blocking(r).some((c) => !isRate(c)));
    const rateRows = rows.filter((r) => blocking(r).some(isRate) && !timeRows.includes(r));
    const confirmedOnly = timeRows.every((r) =>
      blocking(r).every((c) => isRate(c) || (isTime(c) && c.confirmation.status === 'confirmed')),
    );
    const [slow, slowMany] = subject(timeRows);
    const [rate, rateMany] = subject(rateRows);
    const required = timeRows.length === 0 ? 0 : requiredOf(report as RunReport, rows);
    const slower = `${slow} ${slowMany ? 'were' : 'was'} slower than usual in all ${String(required)} passes`;
    const failing = `${rate} returned failing responses`;
    if (timeRows.length > 0 && rateRows.length > 0) {
      return `${slower} and ${failing}: open the report; if this change is intended, ${again}`;
    }
    if (rateRows.length > 0) {
      return `${failing}: check the login and the test data of the tests that call ${rateMany ? 'them' : 'it'}, or the endpoint itself; if the new responses are intended, ${again}`;
    }
    const them = slowMany ? 'them' : 'it';
    if (confirmedOnly) {
      return `${slower}, so the slowdown is probably real: look at what changed in ${them} (the report shows the slowest tests); if this change is intended, ${again}`;
    }
    return `${slow} ${slowMany ? 'are' : 'is'} over ${slowMany ? 'their' : 'its'} limit: look at what changed in ${them} (see the report); if this change is intended, ${again}`;
  }
  if (report.evaluation.confirmation.notConfirmed > 0) {
    const open = rows.filter((r) => keyStatus(r.checks) === 'not-confirmed');
    if (open.length === 0) return null;
    const [who, many] = subject(open);
    return `nothing to do: ${who} ${many ? 'were' : 'was'} slower than usual only in the main pass, not in the confirmation passes (probably chance)`;
  }
  return null;
}
