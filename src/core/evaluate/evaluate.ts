// Evaluation of all keys and the gate decision (09, chapters 4–7).
import type { ResolvedConfig } from '../config/index.ts';
import { methodSettings } from '../config/index.ts';
import { SCHEMA_VERSIONS, schemaIssueToIssue } from '../schema/index.ts';
import type { Aggregates, MethodSettings } from '../stats/index.ts';
import type {
  AggregateStats,
  EvaluatedCheck,
  EvaluationCounts,
  Issue,
  EvaluatedKey,
  KeyEvaluation,
  Kind,
  ThresholdFileInfo,
} from '../types/index.ts';
import { KINDS } from '../types/index.ts';
import {
  compareText,
  fileInfo,
  generatedWarnings,
  emptyFileWarning,
  keysOnDefaultsWarning,
  operationKeysChanged,
  missingFileWarning,
  outdatedWarning,
  plural,
  unseenWarning,
} from './files.ts';
import { defaultLimits, entryLimits } from './limits.ts';
import { dayOf, isMuteActive, keyMuting, mutingWarnings } from './muting.ts';
import type { MutedKey } from './muting.ts';
import { runRateRules } from './rules.ts';
import { environmentSlowWarning, evaluateKindTime, lowSensitivityWarning } from './tolerance.ts';
import type {
  BaselineEvaluation,
  KindTimeEvaluation,
  TimeCheck,
  TimeKeyInput,
} from './tolerance.ts';
import { sourceForKind } from './types.ts';
import type {
  EvaluateOptions,
  Evaluation,
  EvaluationStatus,
  LoadedThresholds,
  LoadedThresholdsFile,
} from './types.ts';
import { entryNotTimedWarning, keyWorkload, workloadShiftWarning } from './workload.ts';
import type { WorkloadRun } from './workload.ts';

/** The main pass of a run: the only pass of a test run, pass 1 of a thresholds run (09-REQ-15). */
const MAIN_PASS = 1;

/**
 * Number of keys with qualified violations that is still tolerated (09-REQ-13, step 5): the
 * integer tolerance, or floor(percent × E / 100) computed on integers so that e.g. "5%" of 40
 * is exactly 2.
 */
export function allowedViolations(tolerance: number | string, evaluated: number): number {
  if (typeof tolerance === 'number') return tolerance;
  const match = /^(\d+)(?:\.(\d+))?%$/u.exec(tolerance);
  if (match === null) throw new Error(`evaluate: invalid gate.tolerance "${tolerance}"`);
  const decimals = match[2] ?? '';
  const scale = 10 ** decimals.length;
  const scaledPercent = Number(match[1]) * scale + (decimals === '' ? 0 : Number(decimals));
  return Math.floor((scaledPercent * evaluated) / (100 * scale));
}

/** Evaluates one key without the gate: limits, checks, result and muting (09, chapter 5). */
function evaluateKey(
  key: string,
  stats: AggregateStats,
  kind: Kind,
  thresholds: LoadedThresholds,
  cfg: ResolvedConfig,
  time: KindTimeEvaluation | null,
  runDay: string,
  run: WorkloadRun,
  minSamples: number,
): EvaluatedKey {
  const file = thresholds[kind];
  if (file.status === 'invalid' || time === null) {
    // Informational limits only; never evaluated with default thresholds (09-REQ-12).
    return {
      result: 'not-evaluated',
      reason: 'thresholds-error',
      thresholdSource: 'default',
      limits: defaultLimits(cfg.checks, kind),
      baseline: null,
      checks: [],
      muted: null,
      workload: null,
    };
  }
  const entries = file.status === 'loaded' ? file.file.entries : {};
  const entry = Object.hasOwn(entries, key) ? entries[key] : undefined;
  const limits =
    entry === undefined ? defaultLimits(cfg.checks, kind) : entryLimits(entry, cfg.checks, kind);
  const timed = time.perKey[key];
  const rates = runRateRules(stats, limits, cfg.checks, minSamples);
  const checks: EvaluatedCheck[] = [...(timed?.checks ?? []).map(timeCheck), ...rates.checks];
  const applicable = (timed?.applicable ?? false) || rates.applicable;
  return {
    result: checks.length === 0 ? 'not-evaluated' : checks.some((c) => !c.passed) ? 'fail' : 'pass',
    reason: checks.length > 0 ? null : applicable ? 'too-few-samples' : 'no-rules',
    thresholdSource: entry === undefined ? 'default' : 'file',
    limits,
    baseline:
      timed?.baseline === null || timed?.baseline === undefined
        ? null
        : reportBaseline(timed.baseline),
    checks,
    muted: entry === undefined ? null : keyMuting(entry, runDay),
    workload: keyWorkload(entry, stats, run, cfg.thresholds.workloadShift.factor),
  };
}

/** A time check of the main pass as it goes to the report (09-REQ-48). */
function timeCheck(check: TimeCheck): EvaluatedCheck {
  const { rule, pass, actual, limit, observed, n, passed, tolerance } = check;
  if (rule === 'median' && tolerance !== undefined) {
    return { rule, pass, n, actual, observed, limit, passed, blocking: false, tolerance };
  }
  return { rule: 'maxMedian', pass, n, actual, observed, limit, passed, blocking: false };
}

/**
 * Baseline values of a key in the report (09-REQ-48). An approximate baseline exists only for a
 * file of 1.x, which is read without one until its center is reconstructed (10-REQ-32).
 */
function reportBaseline(baseline: BaselineEvaluation): KeyEvaluation['baseline'] {
  if (baseline.approximate || baseline.seenInPasses === null || baseline.class === null) {
    throw new Error('evaluate: approximate baselines are not written to the report');
  }
  return {
    center: baseline.center,
    seenInPasses: baseline.seenInPasses,
    class: baseline.class,
    spread: baseline.spread,
    typicalSpread: baseline.typicalSpread ?? 0,
    fromTypicalSpread: baseline.fromTypicalSpread,
    shrunkSpread: baseline.shrunkSpread,
    usualRangePct: baseline.usualRangePct ?? 0,
    threshold: baseline.threshold,
    minDetectableChange: baseline.minDetectableChange,
    approximate: false,
  };
}

/**
 * Time rules of one kind in the main pass (09-REQ-43…46): entries with a baseline get the median
 * rule against their tolerance, entries with maxMedian and keys without a baseline the absolute
 * limit. The main pass is pass 1, in a thresholds run too (09-REQ-15).
 */
function kindTime(
  kind: Kind,
  aggregates: Record<string, AggregateStats>,
  file: LoadedThresholdsFile,
  cfg: ResolvedConfig,
  method: MethodSettings,
  workers: number,
): KindTimeEvaluation | null {
  if (file.status === 'invalid') return null;
  const loaded = file.status === 'loaded' ? file.file : null;
  const entries = loaded?.entries ?? {};
  const keys: Record<string, TimeKeyInput> = {};
  for (const [key, stats] of Object.entries(aggregates)) {
    const entry = Object.hasOwn(entries, key) ? entries[key] : undefined;
    keys[key] = {
      entry:
        entry === undefined
          ? null
          : { baseline: entry.baseline ?? null, maxMedian: entry.maxMedian ?? null },
      pass: stats.perPass.find((p) => p.pass === MAIN_PASS) ?? null,
    };
  }
  return evaluateKindTime({
    kind,
    pass: MAIN_PASS,
    enabled: cfg.checks.time.median.enabled,
    // Confirmation passes (09-REQ-49) are not run yet: the main pass decides, as with
    // confirmation on, so absolute limits need no minimum of samples (09-REQ-44).
    singlePass: false,
    defaultLimit: cfg.checks.time.median.limit[kind],
    typicalSpread: loaded?.typicalSpread ?? null,
    method,
    workers: { baseline: loaded?.generated?.workers ?? null, run: workers },
    keys,
  });
}

/** Violations of this key may block the run (09-REQ-13, step 2). */
function qualifies(evaluation: EvaluatedKey, gate: ResolvedConfig['gate']): boolean {
  if (evaluation.thresholdSource === 'default' && gate.defaultThresholds === 'warn') return false;
  return !isMuteActive(evaluation.muted);
}

/** Sets `blocking` of every check (09-REQ-13, steps 1–6). */
function applyGate(
  perKey: Record<Kind, Record<string, EvaluatedKey>>,
  gate: ResolvedConfig['gate'],
): void {
  const all = KINDS.flatMap((kind) => Object.values(perKey[kind]));
  const qualified = all.filter(
    (e) => qualifies(e, gate) && e.checks.some((check) => !check.passed),
  );
  const evaluated = all.filter((e) => e.result !== 'not-evaluated').length;
  const overTolerance = qualified.length > allowedViolations(gate.tolerance, evaluated);
  for (const evaluation of qualified) {
    for (const check of evaluation.checks) {
      // No hard limit from 2.0.0 (09-REQ-14): over the tolerance every qualified failure blocks.
      check.blocking = !check.passed && overTolerance;
    }
  }
}

/** evaluation.counts.<kind> (09-REQ-17). */
function countKind(
  perKey: Record<string, EvaluatedKey>,
  unseenThresholdEntries: number,
  time: KindTimeEvaluation | null,
): EvaluationCounts {
  const counts: EvaluationCounts = {
    keys: 0,
    fromFile: 0,
    fromDefaults: 0,
    notEvaluated: 0,
    tooFewSamples: 0,
    fileEntriesNotEvaluated: 0,
    withBaseline: time?.withBaseline ?? 0,
    lowSensitivity: time?.lowSensitivity ?? 0,
    unseenThresholdEntries,
    violations: 0,
    blockingViolations: 0,
    muted: 0,
  };
  for (const e of Object.values(perKey)) {
    counts.keys += 1;
    if (isMuteActive(e.muted)) counts.muted += 1;
    if (e.result === 'not-evaluated') {
      counts.notEvaluated += 1;
      if (e.reason === 'too-few-samples') {
        counts.tooFewSamples += 1;
        if (e.thresholdSource === 'file') counts.fileEntriesNotEvaluated += 1;
      }
      continue;
    }
    if (e.thresholdSource === 'file') counts.fromFile += 1;
    else counts.fromDefaults += 1;
    if (e.result === 'fail') counts.violations += 1;
    if (e.checks.some((c) => c.blocking)) counts.blockingViolations += 1;
  }
  return counts;
}

/** evaluation.status (09-REQ-13, step 7). */
function evaluationStatus(
  perKey: Record<Kind, Record<string, EvaluatedKey>>,
  thresholds: LoadedThresholds,
  fatalToolError: boolean,
  kinds: readonly Kind[],
): EvaluationStatus {
  if (fatalToolError || kinds.some((kind) => thresholds[kind].status === 'invalid')) {
    return 'error';
  }
  const checks = KINDS.flatMap((kind) => Object.values(perKey[kind])).flatMap((e) => e.checks);
  if (checks.some((c) => c.blocking)) return 'failed';
  if (checks.some((c) => !c.passed)) return 'warned';
  return 'passed';
}

/**
 * Evaluates every key of the run against the thresholds files and the gate policy (09). Pure:
 * the reporter reads the files (09-REQ-01) and passes the result in `thresholds`.
 */
export function evaluate(
  aggregates: Pick<Aggregates, 'endpoints'> & Partial<Pick<Aggregates, 'steps'>>,
  thresholds: LoadedThresholds,
  cfg: ResolvedConfig,
  opts: EvaluateOptions,
): Evaluation {
  const runDay = dayOf(opts.startedAt);
  const byKind: Record<Kind, Record<string, AggregateStats>> = {
    api: aggregates.endpoints,
    step: aggregates.steps ?? {},
  };
  const perKey: Record<Kind, Record<string, EvaluatedKey>> = { api: {}, step: {} };
  const method = methodSettings(cfg.thresholds.preset);
  const workers = opts.workers ?? 1;
  const time: Record<Kind, KindTimeEvaluation | null> = { api: null, step: null };
  for (const kind of KINDS) {
    time[kind] = kindTime(kind, byKind[kind], thresholds[kind], cfg, method, workers);
    const run: WorkloadRun = {
      passes: opts.passes ?? 1,
      workers,
      kindCount: Object.values(byKind[kind]).reduce((sum, stats) => sum + stats.count, 0),
    };
    for (const key of Object.keys(byKind[kind]).sort(compareText)) {
      const stats = byKind[kind][key];
      if (stats !== undefined) {
        perKey[kind][key] = evaluateKey(
          key,
          stats,
          kind,
          thresholds,
          cfg,
          time[kind],
          runDay,
          run,
          method.minSamples,
        );
      }
    }
  }
  applyGate(perKey, cfg.gate);

  const warnings: Issue[] = [];
  const toolErrors: Issue[] = [];
  const thresholdFiles: ThresholdFileInfo[] = [];
  const unseenCount: Record<Kind, number> = { api: 0, step: 0 };
  // A kind's file is not read while the kind is off, even when it exists (09-REQ-31, 09-REQ-35).
  const activeKinds = KINDS.filter((kind) =>
    kind === 'step' ? cfg.measure.steps.enabled : cfg.measure.api,
  );
  for (const kind of activeKinds) {
    const file = thresholds[kind];
    if (file.kind !== kind) {
      throw new Error(`evaluate: thresholds.${kind} has kind "${file.kind}"`);
    }
    let unseen: string[] = [];
    if (file.status === 'missing') {
      // Only in test mode, for a kind with keys in the run: a kind without keys does not need
      // its file (09-D-17), and a thresholds run writes the file itself (09-REQ-02, 09-D-19).
      if (opts.mode === 'test' && Object.keys(byKind[kind]).length > 0) {
        warnings.push(missingFileWarning(file, opts.env));
      }
    } else if (file.status === 'invalid') {
      toolErrors.push(...file.issues.map(schemaIssueToIssue));
    } else {
      // An empty file (the wizard's, 04-REQ-75) is like a missing one for the hint (09-D-21).
      if (
        opts.mode === 'test' &&
        Object.keys(file.file.entries).length === 0 &&
        Object.keys(byKind[kind]).length > 0
      ) {
        warnings.push(emptyFileWarning(file.path, kind, opts.env));
      }
      if (file.migratedFrom !== undefined) {
        warnings.push(outdatedWarning(file.path, file.migratedFrom, SCHEMA_VERSIONS.thresholds));
      }
      if (file.file.generated !== null) {
        warnings.push(
          ...generatedWarnings(
            file.path,
            file.file.generated,
            opts.env,
            sourceForKind(opts.source, kind),
          ),
        );
      }
      const operationKeys = operationKeysChanged(
        kind,
        file.file.generated,
        sourceForKind(opts.source, kind),
        Object.keys(byKind[kind]),
      );
      // A key is seen when it has an aggregate, even with n = 0 (09-REQ-05).
      unseen = Object.keys(file.file.entries)
        .filter((key) => !Object.hasOwn(byKind[kind], key))
        .sort(compareText);
      if (unseen.length > 0) warnings.push(unseenWarning(file.path, unseen, operationKeys));
      // Evaluated keys without an entry in a file with entries (09-REQ-36): only in test mode;
      // a thresholds run adds the entries itself, an empty file has THRESHOLDS_FILE_EMPTY. Keys
      // without successful samples are left out: a thresholds run never gives them an entry
      // (10-REQ-02).
      if (opts.mode === 'test' && Object.keys(file.file.entries).length > 0) {
        const onDefaults = Object.entries(perKey[kind])
          .filter(
            ([key, e]) =>
              e.thresholdSource === 'default' &&
              e.result !== 'not-evaluated' &&
              (byKind[kind][key]?.successCount ?? 0) > 0,
          )
          .map(([key]) => key)
          .sort(compareText);
        if (onDefaults.length > 0) {
          warnings.push(
            keysOnDefaultsWarning(file.path, kind, onDefaults, opts.env, operationKeys),
          );
        }
      }
      // 1.1.0: entries not timed (09-REQ-39) and workload shifts (09-REQ-41), test mode only.
      if (opts.mode === 'test') {
        const notTimed = entryNotTimedWarning(kind, perKey[kind], byKind[kind], method.minSamples);
        if (notTimed !== null) warnings.push(notTimed);
        const counts = time[kind];
        const sensitivity =
          counts === null
            ? null
            : lowSensitivityWarning(
                kind,
                counts,
                file.file.generated?.sourcePasses ?? null,
                method,
              );
        if (sensitivity !== null) warnings.push(sensitivity);
        const shift = workloadShiftWarning(kind, perKey[kind], byKind[kind]);
        if (shift !== null) warnings.push(shift);
      }
    }
    unseenCount[kind] = unseen.length;
    thresholdFiles.push(fileInfo(file, unseen));
  }

  const counts: Record<Kind, EvaluationCounts> = {
    api: countKind(perKey.api, unseenCount.api, time.api),
    step: countKind(perKey.step, unseenCount.step, time.step),
  };
  // Environment factor of the main pass per kind (09-REQ-45), api before step.
  const environment = activeKinds.flatMap((kind) => {
    const factor = time[kind]?.environment ?? null;
    return factor === null ? [] : [factor];
  });
  if (opts.mode === 'test') {
    const slow = environmentSlowWarning(environment);
    if (slow !== null) warnings.push(slow);
  }

  if (KINDS.every((kind) => Object.keys(byKind[kind]).length === 0)) {
    warnings.push({
      code: 'EVAL_NO_SAMPLES',
      message: 'The run recorded no samples, so nothing was evaluated.',
      hint: 'Check the integration: tests must use the fixtures from withPerfFixtures, and the measure options (include, exclude, resourceTypes) must not filter out every request.',
    });
  }

  const notEvaluated = KINDS.reduce((sum, kind) => sum + counts[kind].fileEntriesNotEvaluated, 0);
  if (notEvaluated > 0) {
    warnings.push({
      code: 'THRESHOLDS_ENTRIES_NOT_EVALUATED',
      message: `${plural(notEvaluated, 'key')} with an entry in the thresholds file had too few samples and ${notEvaluated === 1 ? 'was' : 'were'} not evaluated.`,
      hint: `The key had no successful sample in the main pass, or too few samples for the error rules; check the tests that call it, or accept that the endpoint is called rarely.`,
    });
  }

  const mutedKeys: MutedKey[] = KINDS.flatMap((kind) =>
    Object.entries(perKey[kind]).flatMap(([key, e]) =>
      e.muted === null ? [] : [{ kind, key, muted: e.muted }],
    ),
  );
  warnings.push(...mutingWarnings(mutedKeys, runDay));

  return {
    status: evaluationStatus(perKey, thresholds, opts.fatalToolError, activeKinds),
    gateEnabled: opts.mode === 'test',
    counts,
    environment,
    perKey,
    thresholdFiles,
    warnings,
    toolErrors,
  };
}
