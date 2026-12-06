// Derivation of the thresholds files from a run report (10, chapters 3–8).
import type { ResolvedConfig } from '../config/index.ts';
import { DEFAULT_CONFIG } from '../config/generated/defaults.ts';
import { listPhrase } from '../describe/text.ts';
import { failedOnlyHereHint, failedTestsText, sourceForKind } from '../evaluate/index.ts';
import type { LoadedThresholds, LoadedThresholdsFile, RunSource } from '../evaluate/index.ts';
import {
  COLD_SAMPLES_HINT,
  compareText,
  majorMinor,
  plural,
  sameList,
  sourceDifferences,
} from '../evaluate/files.ts';
import { floorTo, stringifyStable } from '../format/index.ts';
import { SCHEMA_VERSIONS, schemaIssueToIssue } from '../schema/index.ts';
import type { KeyBaseline, KeyPasses, MethodSettings } from '../stats/index.ts';
import { detectableChange, kindBaselines } from '../stats/index.ts';
import { lowSensitivityWarning, sensitivityOf } from '../evaluate/tolerance.ts';
import type {
  AggregateStats,
  Generated,
  Issue,
  Kind,
  Result,
  RunReport,
  ThresholdsEntry,
  ThresholdsFile,
} from '../types/index.ts';
import { KINDS, PACKAGE_NAME, PRUNE_COMMAND, THRESHOLDS_COMMAND } from '../types/index.ts';
import { entrySelfConsistent } from './consistency.ts';
import {
  baselineTolerance,
  hasApproximateBaseline,
  hasBaseline,
  keepClassSpread,
  loosenedMuch,
  multimodalEntries,
  withinHysteresis,
} from './entries.ts';
import type { MultimodalEntry } from './entries.ts';
import { deriveEntry, derivationSettings, isDerivable, keyPassesOf } from './formulas.ts';
import type {
  DeriveOptions,
  DerivedFile,
  DerivedThresholds,
  FileSensitivity,
  TypicalSpreads,
} from './types.ts';

const KIND_NOUN: Record<Kind, string> = { api: 'endpoint', step: 'step' };

/** Aggregates of one kind in the report. */
export function aggregatesOf(report: RunReport, kind: Kind): Record<string, AggregateStats> {
  const byKind: Record<Kind, Record<string, AggregateStats>> = {
    api: report.endpoints,
    step: report.steps,
  };
  return byKind[kind];
}

/**
 * Baselines of every key of the kind with an evaluated sample and the typical spread computed
 * from them (10-REQ-01, 10-REQ-03, 10-REQ-28), before any hysteresis.
 */
export function kindDerivation(
  report: RunReport,
  kind: Kind,
  method: MethodSettings,
): { baselines: Record<string, KeyBaseline>; typicalSpread: TypicalSpreads } {
  const keys: Record<string, KeyPasses> = {};
  for (const [key, stats] of Object.entries(aggregatesOf(report, kind))) {
    if (isDerivable(stats)) keys[key] = keyPassesOf(stats);
  }
  return kindBaselines(keys, method);
}

/**
 * Typical spread of the written file (10-REQ-28): per class the old value when the new one is
 * within thresholds.hysteresis.spread of it; with update: new-only the old one as a whole.
 */
export function fileTypicalSpread(
  old: TypicalSpreads | null,
  fresh: TypicalSpreads,
  thresholds: Pick<ResolvedConfig['thresholds'], 'update' | 'hysteresis'>,
): TypicalSpreads {
  const { update, hysteresis } = thresholds;
  if (old === null) return fresh;
  if (update === 'new-only') return structuredClone(old);
  const pick = (cls: 'frequent' | 'rare'): TypicalSpreads['frequent'] =>
    keepClassSpread(old[cls], fresh[cls], hysteresis.spread) ? { ...old[cls] } : { ...fresh[cls] };
  return { frequent: pick('frequent'), rare: pick('rare') };
}

/**
 * Sensitivity of a file after the derivation (10-REQ-29): entries with a baseline whose key was
 * seen in the run, those with a minimum detectable change of at least lowSensitivityFactor (and
 * of these the ones low only through minChangeMs, D-85), and those seen in one pass only.
 */
export function fileSensitivity(
  entries: Record<string, ThresholdsEntry>,
  aggregates: Record<string, AggregateStats>,
  typical: TypicalSpreads | null,
  method: MethodSettings,
  kind: Kind,
): FileSensitivity {
  const result: FileSensitivity = {
    withBaseline: 0,
    lowSensitivity: 0,
    lowSensitivityFast: 0,
    seenOnce: 0,
    factor: method.lowSensitivityFactor,
    minChangeMs: method.minChangeMs,
  };
  for (const [key, entry] of Object.entries(entries)) {
    if (!hasBaseline(entry) || !Object.hasOwn(aggregates, key)) continue;
    result.withBaseline += 1;
    // Steps with several groups of pass medians: MDC from t_m (08-REQ-60); minChangeMs (D-85).
    const { threshold } = baselineTolerance(entry.baseline, typical, method, kind);
    const mdc = detectableChange(threshold, entry.baseline.center, method.minChangeMs);
    const low = sensitivityOf({ threshold, minDetectableChange: mdc }, method);
    if (low !== null) result.lowSensitivity += 1;
    if (low === 'fast') result.lowSensitivityFast += 1;
    if (entry.baseline.seenInPasses === 1) result.seenOnce += 1;
  }
  return result;
}

/** Steps named in THRESHOLDS_MULTIMODAL before "and N more" (10-REQ-36). */
const MULTIMODAL_SHOWN = 5;

/**
 * THRESHOLDS_MULTIMODAL (10-REQ-36): one warning for the steps of the written file with several
 * groups of pass medians, up to 5 named with the lowest and the highest group; null without any.
 */
export function multimodalWarning(list: readonly MultimodalEntry[]): Issue | null {
  if (list.length === 0) return null;
  const one = list.length === 1;
  const named = list.map(
    (e) =>
      `"${e.key}" (about ${String(Math.round(e.modes.low))} ms or about ${String(Math.round(e.modes.high))} ms)`,
  );
  const steps = listPhrase(named, MULTIMODAL_SHOWN, ' (see thresholds-diff.md)');
  const covers = one
    ? 'Its limit covers the slower time, so it detects only big slowdowns'
    : 'Their limits cover the slower time, so they detect only big slowdowns';
  return {
    code: 'THRESHOLDS_MULTIMODAL',
    message: `${plural(list.length, 'step')} took clearly different times in different passes of this run: ${steps}. ${covers}, and a measurement run that hits a time not seen here can still fail.`,
    hint: 'If a step\'s time depends on test data or on waiting in the test (for example a step done only "if needed"), make it take the same path in every run, exclude it (measure.steps.exclude), or give it a fixed limit: replace its entry in the thresholds file with "maxMedian" (ms), "locked": true and a "note".',
  };
}

/** measure.coldSamples of the report's config snapshot; the schema default when missing. */
function coldSamplesOf(report: RunReport): number {
  return report.config.measure?.coldSamples ?? DEFAULT_CONFIG.measure.coldSamples;
}

/** Fingerprint of the source report compared with `generated` (09-REQ-04, 10-REQ-11). */
export function reportSource(report: RunReport): RunSource {
  const browsers = report.runConditions.projects
    .filter((p) => p.role === 'measured' && p.browserName !== null)
    .map((p) => p.browserName ?? '');
  const { platform, arch, ci, cpuCount, cpuModel } = report.host;
  return {
    browsers: [...new Set(browsers)].sort(compareText),
    playwrightVersion: report.playwright.version,
    host: { platform, arch, ci, cpuCount, cpuModel },
    normalization: report.normalization,
    stepNormalization: report.stepNormalization,
    coldSamples: coldSamplesOf(report),
  };
}

/** Refusals of 10-REQ-13, in the order listed there; null when derivation may proceed. */
function refusal(
  report: RunReport,
  cfg: ResolvedConfig,
  existing: LoadedThresholds,
): Issue[] | null {
  // Fewer than 3 measured passes (D-80), checked first (D-85): the spread between passes is not
  // known, and a failed setup in every pass also gives TESTS_FAILED_TOO_MANY in the source.
  const { planned, completed, failed } = report.passes;
  if (report.mode === 'thresholds' && completed < 3 && failed.length > 0) {
    const not = `${failed.length === 1 ? 'pass' : 'passes'} ${listPhrase(failed.map(String), failed.length)} ${failed.length === 1 ? 'was' : 'were'} not`;
    return [
      {
        code: 'THRESHOLDS_SOURCE_INCOMPLETE',
        message: `${completed === 0 ? `No pass of ${String(planned)} was measured (see the warnings)` : `Only ${String(completed)} of ${String(planned)} passes ${completed === 1 ? 'was' : 'were'} measured (${not}: see the warnings)`}; at least 3 are needed to learn how much timings vary between passes. No thresholds file was written.`,
        hint: 'Fix the cause given for these passes, then run the thresholds run again.',
      },
    ];
  }
  const incomplete: string[] = [];
  if (report.tests.status === 'interrupted' || report.tests.status === 'timedout') {
    incomplete.push(`tests ${report.tests.status}`);
  }
  if (report.toolErrors.length > 0) {
    const codes = [...new Set(report.toolErrors.map((issue) => issue.code))];
    incomplete.push(`tool errors: ${codes.join(', ')}`);
  }
  if (incomplete.length > 0) {
    return [
      {
        code: 'THRESHOLDS_SOURCE_INCOMPLETE',
        message: `The source report is incomplete or untrustworthy (${incomplete.join('; ')}); no thresholds file was written.`,
        hint: `Fix the cause and derive again with \`${THRESHOLDS_COMMAND}\`: thresholds are derived from complete runs only.`,
      },
    ];
  }
  if (KINDS.every((kind) => Object.keys(aggregatesOf(report, kind)).length === 0)) {
    return [
      {
        code: 'THRESHOLDS_EMPTY_REPORT',
        message: 'The source report has no samples; no thresholds file was written.',
        hint: 'Check the integration: tests must use the fixtures from withPerfFixtures, and the measure options must not filter out every request.',
      },
    ];
  }
  const derivable = KINDS.some((kind) =>
    Object.values(aggregatesOf(report, kind)).some((stats) => isDerivable(stats)),
  );
  if (!derivable) {
    return [
      {
        code: 'THRESHOLDS_NOTHING_TO_DERIVE',
        message:
          'No key has an evaluated sample (a successful response with timing); no thresholds file was written.',
        hint: 'Check the login and the test data of the measured tests: every call failed or was not timed.',
      },
    ];
  }
  const invalid = KINDS.flatMap((kind) => {
    const file = existing[kind];
    return file.status === 'invalid' ? file.issues.map(schemaIssueToIssue) : [];
  });
  return invalid.length > 0 ? invalid : null;
}

/** The generated block of a file written now (10-REQ-11). */
function generatedBlock(
  report: RunReport,
  cfg: ResolvedConfig,
  kind: Kind,
  opts: DeriveOptions,
  method: MethodSettings,
): Generated {
  const source = reportSource(report);
  const sampleCount = Object.values(aggregatesOf(report, kind)).reduce(
    (sum, stats) => sum + stats.successCount,
    0,
  );
  return {
    tool: { name: PACKAGE_NAME, version: opts.toolVersion },
    env: opts.env,
    sourceRunId: report.runId,
    sourceRunStartedAt: report.startedAt,
    sourceSampleCount: sampleCount,
    derivation: derivationSettings(cfg, kind, method),
    browsers: source.browsers,
    playwrightVersion: source.playwrightVersion,
    host: source.host,
    // The step file carries the step fingerprint (10-REQ-22, 06-REQ-25).
    normalization: kind === 'step' ? (report.stepNormalization ?? '') : source.normalization,
    coldSamples: coldSamplesOf(report),
    sourcePasses: report.passes.completed,
    // Effective workers and shards of the thresholds run (10-REQ-11, D-61, 17-REQ-30).
    workers: report.runConditions.workers,
    shards: report.shards?.total ?? 1,
  };
}

/**
 * Fields of `generated` whose change makes the file be written (10-REQ-12, 10-D-20): every field
 * the evaluation compares (09-REQ-04, with coldSamples from 1.1.0, 10-REQ-26), but not tool,
 * source* or the Playwright patch version.
 */
function generatedChanged(before: Generated, after: Generated): boolean {
  return (
    before.env !== after.env ||
    stringifyStable(before.derivation) !== stringifyStable(after.derivation) ||
    !sameList(before.browsers, after.browsers) ||
    majorMinor(before.playwrightVersion) !== majorMinor(after.playwrightVersion) ||
    stringifyStable(before.host) !== stringifyStable(after.host) ||
    before.normalization !== after.normalization ||
    before.coldSamples !== after.coldSamples ||
    before.workers !== after.workers ||
    before.shards !== after.shards
  );
}

/**
 * Source block of an entry (10-REQ-26): samples of the key in the source run, the completed
 * passes and the key's share of all samples of the kind, 4 places rounded down.
 */
function sourceBlock(
  stats: AggregateStats,
  kindCount: number,
  passes: number,
  workers: number,
): NonNullable<ThresholdsEntry['source']> {
  return {
    count: stats.count,
    successCount: stats.successCount,
    passes,
    share: kindCount === 0 ? 0 : floorTo(stats.count / kindCount, 4),
    workers,
  };
}

/** Manual limit, muting and note of an entry, kept on every recomputation (10-REQ-21). */
function humanFields(entry: ThresholdsEntry): ThresholdsEntry {
  const fields: ThresholdsEntry = {};
  if (entry.maxMedian !== undefined) fields.maxMedian = entry.maxMedian;
  if (entry.note !== undefined) fields.note = entry.note;
  if (entry.gate !== undefined) fields.gate = entry.gate;
  if (entry.until !== undefined) fields.until = entry.until;
  return fields;
}

interface KindResult {
  file: DerivedFile;
  warnings: Issue[];
  loosenedMuch: number;
}

function deriveKind(
  report: RunReport,
  cfg: ResolvedConfig,
  file: Exclude<LoadedThresholdsFile, { status: 'invalid' }>,
  opts: DeriveOptions,
  method: MethodSettings,
): KindResult {
  const kind = file.kind;
  const aggregates = aggregatesOf(report, kind);
  const keys = Object.keys(aggregates).sort(compareText);
  // Baselines of every key first, then the typical spread from them (10-REQ-03).
  const derivation = kindDerivation(report, kind, method);
  const derivable = new Set(Object.keys(derivation.baselines));
  const warnings: Issue[] = [];
  if (derivable.size === 0) {
    // 10-REQ-14: the kind is not written; an existing file stays as it is.
    if (keys.length > 0) {
      warnings.push({
        code: 'THRESHOLDS_KIND_SKIPPED',
        message: `No ${KIND_NOUN[kind]} key has an evaluated sample (a successful response with timing); ${file.path} was not written.`,
        hint: 'Check the login and the test data of the tests that call these keys.',
      });
    }
    return { file: { kind, content: null, changed: false }, warnings, loosenedMuch: 0 };
  }

  const loaded = file.status === 'loaded' ? file : null;
  // A file without entries (the wizard's empty file, 04-REQ-75) has nothing written by hand.
  if (
    loaded !== null &&
    loaded.file.generated === null &&
    Object.keys(loaded.file.entries).length > 0
  ) {
    warnings.push({
      code: 'THRESHOLDS_MANUAL_FILE',
      message: `${loaded.path} was written by hand (generated: null); its entries with a usual time that are not locked are recomputed.`,
      hint: 'Mark entries you want to keep as they are with "locked": true.',
    });
  }
  if (loaded !== null && loaded.file.generated !== null) {
    const {
      diffs,
      timing,
      keys: keysDiffer,
      cold,
    } = sourceDifferences(loaded.file.generated, sourceForKind(reportSource(report), kind));
    if (diffs.length > 0) {
      const hints: string[] = [];
      if (timing) {
        hints.push(
          `Deriving on another machine, browser or Playwright version shifts all limits at once: derive on the CI infrastructure that evaluates the runs (a thresholds run in CI, then commit the thresholds files it wrote).`,
        );
      }
      if (keysDiffer) {
        hints.push(
          `Another normalization changes the keys: entries of old keys are kept as unseen until removed with \`${PRUNE_COMMAND}\`.`,
        );
      }
      if (cold) hints.push(COLD_SAMPLES_HINT);
      warnings.push({
        code: 'THRESHOLDS_SOURCE_MISMATCH',
        message: `Thresholds in ${loaded.path} were derived under other conditions than the source report (file / source report): ${diffs.join('; ')}.`,
        hint: hints.join(' '),
      });
    }
  }

  // Typical spread of the new file after its hysteresis (10-REQ-28); the entries' hysteresis
  // compares shrunk spreads with it (10-REQ-18).
  const before = loaded?.file.entries ?? {};
  const typical = fileTypicalSpread(
    loaded?.file.typicalSpread ?? null,
    derivation.typicalSpread,
    cfg.thresholds,
  );
  const hysteresis = cfg.thresholds.hysteresis;

  // Existing entries (10-REQ-07), then new keys.
  const kindCount = keys.reduce((sum, key) => sum + (aggregates[key]?.count ?? 0), 0);
  const passes = report.passes.completed;
  const workers = report.runConditions.workers;
  const derived = (key: string, stats: AggregateStats): ThresholdsEntry | null => {
    const baseline = derivation.baselines[key];
    return baseline === undefined
      ? null
      : {
          ...deriveEntry(baseline, stats, kind, cfg),
          source: sourceBlock(stats, kindCount, passes, workers),
        };
  };
  const entries: Record<string, ThresholdsEntry> = {};
  let much = 0;
  // Rows of 10-REQ-31 of a 1.x file: rows 4 and 5 were generated by 1.x (10-REQ-33).
  const rows = loaded?.rows;
  for (const key of Object.keys(before).sort(compareText)) {
    const old = before[key];
    if (old === undefined) continue;
    const stats = Object.hasOwn(aggregates, key) ? aggregates[key] : undefined;
    const row = rows?.[key]?.row;
    // An approximate entry or a 1.x entry of row 5 is replaced, not compared (10-REQ-33, 10-REQ-34).
    const migrates = old.locked !== true && (hasApproximateBaseline(old) || row === 5);
    if (old.locked === true || (!hasBaseline(old) && !migrates)) {
      // Locked or written by hand: kept byte for byte, also with pruning (10-REQ-07, 10-REQ-08).
      entries[key] = structuredClone(old);
      continue;
    }
    if (stats === undefined) {
      // Unseen: kept unless pruning (10-REQ-10).
      if (!opts.prune) entries[key] = structuredClone(old);
      continue;
    }
    const fresh = derived(key, stats);
    // new-only keeps the entries measured by 2.0; an entry from 1.x is measured as a new key (D-86).
    const keep = cfg.thresholds.update === 'new-only' && !migrates;
    if (fresh === null || keep || !hasBaseline(fresh)) {
      entries[key] = structuredClone(old);
      continue;
    }
    if (migrates) {
      // A new baseline without hysteresis; the 1.x median limit of row 5 is not a manual limit.
      const human = humanFields(old);
      if (row === 5) delete human.maxMedian;
      entries[key] = { ...fresh, ...human };
      continue;
    }
    if (!hasBaseline(old)) throw new Error('deriveKind: unreachable entry without a baseline');
    // Hysteresis (10-REQ-18): keep the whole entry when it is close and still self-consistent.
    if (
      withinHysteresis(old, fresh, typical, method, hysteresis) &&
      entrySelfConsistent(old, stats, kind, cfg)
    ) {
      // Kept with its baseline and source; fields it lacks come from this run (10-REQ-27).
      const kept: ThresholdsEntry = structuredClone(old);
      if (kept.maxNonSuccessRate === undefined && fresh.maxNonSuccessRate !== undefined) {
        kept.maxNonSuccessRate = fresh.maxNonSuccessRate;
      }
      kept.source ??= sourceBlock(stats, kindCount, passes, workers);
      entries[key] = kept;
      continue;
    }
    entries[key] = { ...fresh, ...humanFields(old) };
    if (loosenedMuch(old, fresh, cfg.thresholds.loosenWarnRelative)) much += 1;
  }
  for (const key of derivable) {
    const stats = aggregates[key];
    if (Object.hasOwn(before, key) || stats === undefined) continue;
    const entry = derived(key, stats);
    if (entry !== null) entries[key] = entry;
  }

  const generated = generatedBlock(report, cfg, kind, opts, method);
  const content: ThresholdsFile = {
    schemaVersion: SCHEMA_VERSIONS.thresholds,
    kind,
    generated,
    typicalSpread: typical,
    entries: Object.fromEntries(
      Object.keys(entries)
        .sort(compareText)
        .map((key) => [key, entries[key] ?? {}]),
    ),
  };
  const changed =
    loaded === null ||
    loaded.migratedFrom !== undefined ||
    loaded.file.generated === null ||
    stringifyStable(loaded.file.typicalSpread ?? null) !== stringifyStable(typical) ||
    stringifyStable(loaded.file.entries) !== stringifyStable(content.entries) ||
    generatedChanged(loaded.file.generated, generated);
  const written = changed ? content : structuredClone(loaded.file);
  // Sensitivity of the file as written (10-REQ-29).
  const sensitivity = fileSensitivity(
    written.entries,
    aggregates,
    written.typicalSpread ?? null,
    method,
    kind,
  );
  const lowSensitivity = lowSensitivityWarning(
    kind,
    sensitivity,
    passes,
    method,
    generated?.workers ?? null,
  );
  if (lowSensitivity !== null) warnings.push(lowSensitivity);
  // Steps with several groups of pass medians (10-REQ-36); api is not checked (08-D-31).
  if (kind === 'step') {
    const multimodal = multimodalWarning(
      multimodalEntries(written.entries, aggregates, written.typicalSpread ?? null, method),
    );
    if (multimodal !== null) warnings.push(multimodal);
  }
  return {
    file: { kind, content: written, changed },
    warnings,
    loosenedMuch: much,
  };
}

/**
 * New content of the thresholds files of both kinds (10, chapter 10). Pure (10-REQ-12): no clock,
 * no randomness; the same report, config and existing files give identical bytes. The caller
 * reads the existing files (as in 09-REQ-01), writes the changed ones and reports the diff.
 */
export function deriveThresholds(
  report: RunReport,
  cfg: ResolvedConfig,
  existing: LoadedThresholds,
  opts: DeriveOptions,
): Result<DerivedThresholds, Issue> {
  for (const kind of KINDS) {
    const found: string = existing[kind].kind;
    if (found !== kind) {
      throw new Error(`deriveThresholds: existing.${kind} has kind "${found}"`);
    }
  }
  const refused = refusal(report, cfg, existing);
  if (refused !== null) return { ok: false, issues: refused };

  const warnings: Issue[] = [];
  if (report.env !== opts.env) {
    const show = (v: string | null): string => (v === null ? 'none' : `"${v}"`);
    warnings.push({
      code: 'THRESHOLDS_ENV_MISMATCH',
      message: `The source report was recorded for environment ${show(report.env)}, but the thresholds are written for environment ${show(opts.env)}.`,
      hint: 'Check PW_PERF_ENV and run.env: the files are written for the current environment label.',
    });
  }
  const later = opts.failedInLaterPasses ?? [];
  if (report.tests.unexpected > 0 || later.length > 0) {
    // 08-D-30: tests that failed only in passes 2…N are named apart; their samples of those
    // passes are not in the baseline (10-REQ-15).
    const { their, list } = failedTestsText(later);
    const n = later.length;
    const laterText =
      n === 0
        ? ''
        : ` ${String(n)} ${n === 1 ? 'test' : 'tests'} passed in pass 1 but failed in later passes of the thresholds run; ${their} samples from those passes are not used for the usual time: ${list}.`;
    warnings.push({
      code: 'THRESHOLDS_SOURCE_TESTS_FAILED',
      message: `The source report has ${plural(report.tests.unexpected, 'failed test execution')}; samples of failed tests may raise the thresholds.${laterText}`,
      hint:
        n === 0
          ? 'Review the diff before committing, or fix the tests and derive again.'
          : failedOnlyHereHint(n),
    });
  }
  if (report.mode === 'test') {
    warnings.push({
      code: 'THRESHOLDS_SOURCE_TEST_MODE',
      message:
        'The source report comes from test mode, which runs fewer repetitions than a thresholds run.',
      hint: `Prefer a report of a thresholds run (\`${THRESHOLDS_COMMAND}\`) as the source.`,
    });
  }

  const method = cfg.thresholds.method;
  const files: DerivedFile[] = [];
  let much = 0;
  for (const kind of KINDS) {
    const file = existing[kind];
    if (file.status === 'invalid') throw new Error('deriveThresholds: unreachable invalid file');
    // A kind without keys and without a file is left out of the result and the diff, e.g. steps
    // while measure.steps is off; api only while measure.api is off (10-REQ-22).
    if ((kind !== 'api' || !cfg.measure.api) && file.status === 'missing') {
      if (Object.keys(aggregatesOf(report, kind)).length === 0) continue;
    }
    const result = deriveKind(report, cfg, file, opts, method);
    files.push(result.file);
    warnings.push(...result.warnings);
    much += result.loosenedMuch;
  }
  if (much > 0) {
    const percent = Math.round(cfg.thresholds.loosenWarnRelative * 100);
    warnings.push({
      code: 'THRESHOLDS_LOOSENED_MUCH',
      message: `${plural(much, 'entry has', 'entries have')} a usual time that grew by more than ${percent}% in this derivation.`,
      hint: 'Check that the new thresholds do not accept a regression; the entries are marked with ! in the diff.',
    });
  }
  return { ok: true, value: { files, warnings } };
}
