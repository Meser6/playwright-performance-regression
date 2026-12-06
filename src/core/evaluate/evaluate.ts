// Evaluation of all keys and the gate decision (09, chapters 4–7).
import type { ResolvedConfig } from '../config/index.ts';
import { SCHEMA_VERSIONS, schemaIssueToIssue } from '../schema/index.ts';
import { QUOTED_KEYS_ON_DEFAULTS_NOTE } from '../describe/quoted.ts';
import type { Aggregates, PassKeys } from '../stats/index.ts';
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
  methodOutdatedWarning,
  missingFileWarning,
  outdatedWarning,
  plural,
  unseenWarning,
} from './files.ts';
import type { OutdatedFile } from './files.ts';
import {
  CONFIRMATION_OFF_WARNING,
  confirmCheck,
  confirmationIncompleteErrors,
  confirmationMode,
  confirmationSummary,
  isInformational,
  kindTimeInPass,
  mergeShardChecks,
  notConfirmedWarning,
  pendingChecks,
  requiredPasses,
} from './confirmation.ts';
import type {
  ConfirmationMode,
  ConfirmationPassInput,
  ConfirmedCheck,
  DueCheck,
  EvaluatedPass,
  PassTable,
  UnresolvedCause,
} from './confirmation.ts';
import { defaultLimits, entryLimits } from './limits.ts';
import { dayOf, isMuteActive, keyMuting, mutingWarnings } from './muting.ts';
import type { MutedKey } from './muting.ts';
import { runRateRules } from './rules.ts';
import { environmentSlowWarning, lowSensitivityWarning } from './tolerance.ts';
import { workersDifferWarning } from './workers.ts';
import { stepOutsideRequestsWarning, stepsOutsideRequests } from './steps-outside.ts';
import type { BaselineEvaluation, KindTimeEvaluation, TimeCheck } from './tolerance.ts';
import { failsAnyway } from './unresolved.ts';
import { sourceForKind } from './types.ts';
import type { EvaluateOptions, Evaluation, EvaluationStatus, LoadedThresholds } from './types.ts';
import { entryNotTimedWarning, keyWorkload, workloadShiftWarning } from './workload.ts';
import type { WorkloadRun } from './workload.ts';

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
  confirm: (check: TimeCheck, qualified: boolean, informational: boolean) => ConfirmedCheck,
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
  const muted = entry === undefined ? null : keyMuting(entry, runDay);
  const qualified =
    entry === undefined ? cfg.gate.defaultThresholds !== 'warn' : !isMuteActive(muted);
  const checks: EvaluatedCheck[] = [
    ...(timed?.checks ?? []).map((check) => {
      // An informational check may not block, so it starts no pass (09-REQ-70).
      const info = isInformational(check, timed?.baseline);
      return timeCheck(check, confirm(check, qualified && !info, info));
    }),
    ...rates.checks,
  ];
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
    muted,
    workload: keyWorkload(entry, stats, run, cfg.thresholds.workloadShift.factor),
  };
}

/**
 * A time check of the main pass as it goes to the report (09-REQ-48) with its confirmation
 * (09-REQ-49): `passed` is false only when the exceedance is confirmed in this run or evaluated
 * without confirmation (single-pass).
 */
function timeCheck(check: TimeCheck, confirmed: ConfirmedCheck): EvaluatedCheck {
  const { rule, pass, actual, limit, observed, n, tolerance } = check;
  const { confirmation } = confirmed;
  const passed = confirmation.status !== 'confirmed' && confirmation.status !== 'single-pass';
  if (rule === 'median' && tolerance !== undefined) {
    return {
      rule,
      pass,
      n,
      actual,
      observed,
      limit,
      passed,
      blocking: false,
      confirmation,
      tolerance,
    };
  }
  return {
    rule: 'maxMedian',
    pass,
    n,
    actual,
    observed,
    limit,
    passed,
    blocking: false,
    confirmation,
  };
}

/**
 * Baseline values of a key in the report (09-REQ-48): measured, or approximate from a 1.x median
 * limit (08-REQ-59, D-62) without the values a 1.x file does not have.
 */
function reportBaseline(baseline: BaselineEvaluation): KeyEvaluation['baseline'] {
  if (baseline.approximate) {
    return {
      center: baseline.center,
      seenInPasses: null,
      class: null,
      spread: null,
      typicalSpread: null,
      fromTypicalSpread: false,
      shrunkSpread: baseline.shrunkSpread,
      usualRangePct: null,
      threshold: baseline.threshold,
      minDetectableChange: baseline.minDetectableChange,
      modes: null,
      approximate: true,
      legacy: baseline.legacy ?? { median: baseline.center, smallSample: null },
    };
  }
  if (baseline.seenInPasses === null || baseline.class === null) {
    throw new Error('evaluate: a measured baseline needs seenInPasses and class');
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
    modes: baseline.modes,
    approximate: false,
    legacy: null,
  };
}

/** Per-pass data of the run by pass, kind and key, from the aggregates (08-REQ-48). */
function passTable(byKind: Record<Kind, Record<string, AggregateStats>>): PassTable {
  const table: PassTable = {};
  for (const kind of KINDS) {
    for (const key of Object.keys(byKind[kind]).sort(compareText)) {
      for (const element of byKind[kind][key]?.perPass ?? []) {
        const pass = (table[element.pass] ??= { api: {}, step: {} } as PassKeys);
        pass[kind][key] = { ...element };
      }
    }
  }
  return table;
}

/** Violations of this key may block the run (09-REQ-13, step 2). */
function qualifies(evaluation: EvaluatedKey, gate: ResolvedConfig['gate']): boolean {
  if (evaluation.thresholdSource === 'default' && gate.defaultThresholds === 'warn') return false;
  return !isMuteActive(evaluation.muted);
}

/**
 * A failed check that may block (09-REQ-13, step 2): from 2.0.0 not a median check evaluated in
 * one pass without confirmation (09-REQ-52), and not an informational check (09-REQ-70).
 */
function qualifiedFailure(check: EvaluatedCheck, evaluation: EvaluatedKey): boolean {
  if (check.passed || isInformational(check, evaluation.baseline)) return false;
  return !(check.rule === 'median' && check.confirmation.status === 'single-pass');
}

/** The key of an evaluation may block (09-REQ-13, step 2); undefined: no evaluation. */
function keyQualifies(evaluation: EvaluatedKey | undefined, gate: ResolvedConfig['gate']): boolean {
  return evaluation !== undefined && qualifies(evaluation, gate);
}

/** Each key once, in input order. */
function uniqueKeys<T extends { kind: Kind; key: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = `${item.kind}\u0000${item.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Sets `blocking` of every check (09-REQ-13, steps 1–6). */
function applyGate(
  perKey: Record<Kind, Record<string, EvaluatedKey>>,
  gate: ResolvedConfig['gate'],
): void {
  const all = KINDS.flatMap((kind) => Object.values(perKey[kind]));
  const qualified = all.filter(
    (e) => qualifies(e, gate) && e.checks.some((c) => qualifiedFailure(c, e)),
  );
  const evaluated = all.filter((e) => e.result !== 'not-evaluated').length;
  const overTolerance = qualified.length > allowedViolations(gate.tolerance, evaluated);
  for (const evaluation of qualified) {
    for (const check of evaluation.checks) {
      // No hard limit from 2.0.0 (09-REQ-14): over the tolerance every qualified failure blocks.
      check.blocking = qualifiedFailure(check, evaluation) && overTolerance;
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
    lowSensitivityFast: time?.lowSensitivityFast ?? 0,
    approximate: time?.approximate ?? 0,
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
  gateEnabled: boolean,
): EvaluationStatus {
  if (fatalToolError || kinds.some((kind) => thresholds[kind].status === 'invalid')) {
    return 'error';
  }
  const keys = KINDS.flatMap((kind) => Object.values(perKey[kind]));
  if (keys.some((e) => e.checks.some((c) => c.blocking))) return 'failed';
  // An informational exceedance of a test run does not warn (09-REQ-70 point 4).
  const warns = (e: EvaluatedKey, c: EvaluatedCheck): boolean =>
    !c.passed && !(gateEnabled && isInformational(c, e.baseline));
  if (keys.some((e) => e.checks.some((c) => warns(e, c)))) return 'warned';
  return 'passed';
}

/**
 * Evaluates every key of the run against the thresholds files and the gate policy (09). Pure:
 * the reporter reads the files (09-REQ-01) and passes the result in `thresholds`.
 */
export function evaluate(
  aggregates: Pick<Aggregates, 'endpoints'> & Partial<Pick<Aggregates, 'steps' | 'testBreakdown'>>,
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
  const method = cfg.thresholds.method;
  const workers = opts.workers ?? 1;
  const table = passTable(byKind);
  const confirmation = opts.confirmation;
  const mode: ConfirmationMode = confirmationMode(opts.mode, confirmation);
  const inputPasses = mode === 'off' ? [] : confirmation.passes;
  const required = requiredPasses(mode, method.confirmationPasses, inputPasses.length);
  const maxPasses =
    mode === 'off' ? 0 : mode === 'extra-passes' ? method.confirmationPasses : required - 1;
  const time: Record<Kind, KindTimeEvaluation | null> = { api: null, step: null };
  const shardChecks = opts.mode === 'test' ? opts.shardTimeChecks : undefined;
  let splitKeys = 0;
  const later = new Map<number, Record<Kind, KindTimeEvaluation | null>>();
  // The merge does not evaluate the passes of the shards again (17-REQ-29).
  for (const pass of shardChecks === undefined ? inputPasses : []) {
    if (pass.status === 'completed') later.set(pass.pass, { api: null, step: null });
  }
  const evaluated: { kind: Kind; key: string; check: TimeCheck; confirmed: ConfirmedCheck }[] = [];
  for (const kind of KINDS) {
    const ctx = { kind, file: thresholds[kind], cfg, method, workers };
    time[kind] = kindTimeInPass(
      ctx,
      1,
      table[opts.mainPass ?? 1]?.[kind] ?? {},
      mode === 'off',
      Object.keys(byKind[kind]),
    );
    // Merge of a sharded test run (17-REQ-29): the time checks come from the shards.
    const fromShards =
      shardChecks === undefined
        ? null
        : mergeShardChecks(kind, time[kind], shardChecks, confirmation.passes);
    const merged = time[kind];
    if (fromShards !== null && merged !== null) {
      splitKeys += fromShards.split;
      for (const key of Object.keys(merged.perKey)) {
        const entry = merged.perKey[key];
        if (entry !== undefined) entry.checks = fromShards.checks.get(key) ?? [];
      }
    }
    for (const [pass, record] of later) {
      record[kind] = kindTimeInPass(ctx, pass, table[pass]?.[kind] ?? {}, false);
    }
    const passes: EvaluatedPass[] = inputPasses.map((p) => ({
      pass: p.pass,
      shard: p.shard,
      status: p.status,
      time: later.get(p.pass) ?? null,
    }));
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
          (check, qualified, informational) => {
            // Extra passes start only for checks that may block (09-REQ-49, step 2); the others
            // are evaluated in the passes started for them.
            const confirmed =
              fromShards?.confirmed.get(`${key}\u0000${check.rule}`) ??
              confirmCheck(check, kind, key, passes, {
                mode,
                required,
                qualified,
                informational,
              });
            evaluated.push({ kind, key, check, confirmed });
            return confirmed;
          },
        );
      }
    }
  }
  applyGate(perKey, cfg.gate);

  const warnings: Issue[] = [];
  const toolErrors: Issue[] = [];
  const thresholdFiles: ThresholdFileInfo[] = [];
  const unseenCount: Record<Kind, number> = { api: 0, step: 0 };
  const outdated: OutdatedFile[] = [];
  const approximateEntries: { kind: Kind; count: number }[] = [];
  // A kind's file is not read while the kind is off, even when it exists (09-REQ-31, 09-REQ-35).
  const activeKinds = KINDS.filter((kind) =>
    kind === 'step' ? cfg.measure.steps.enabled : cfg.measure.api,
  );
  const statusNow = (): EvaluationStatus =>
    evaluationStatus(perKey, thresholds, opts.fatalToolError, activeKinds, opts.mode === 'test');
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
      // A file of 1.x gets THRESHOLDS_METHOD_OUTDATED instead (02-REQ-12, 09-REQ-55).
      if (file.migratedFrom !== undefined && file.legacy === undefined) {
        warnings.push(outdatedWarning(file.path, file.migratedFrom, SCHEMA_VERSIONS.thresholds));
      }
      if (opts.mode === 'test') {
        if (file.legacy !== undefined && file.legacy.entries > 0) {
          outdated.push({ kind, path: file.path, legacy: file.legacy });
        } else if (file.legacy === undefined) {
          const count = Object.values(file.file.entries).filter(
            (entry) => entry.baseline !== undefined && 'approximate' in entry.baseline,
          ).length;
          if (count > 0) approximateEntries.push({ kind, count });
        }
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
          const warning = keysOnDefaultsWarning(
            file.path,
            kind,
            onDefaults,
            opts.env,
            operationKeys,
          );
          // The quoted-values variant names some of these keys (06-REQ-40 point 6).
          const quoted = new Set(kind === 'step' ? (opts.quotedStepKeys ?? []) : []);
          if (onDefaults.some((key) => quoted.has(key))) {
            warning.hint = `${warning.hint} ${QUOTED_KEYS_ON_DEFAULTS_NOTE}`;
          }
          warnings.push(warning);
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
                file.file.generated?.workers ?? null,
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
  const summary = confirmationSummary(
    mode,
    maxPasses,
    inputPasses,
    evaluated.map(({ kind, key, confirmed }) => ({
      kind,
      key,
      confirmation: confirmed.confirmation,
    })),
  );
  // Environment factor of every evaluated pass per kind (09-REQ-45): the main pass and the passes
  // used as confirmation, by pass, api before step.
  const usedPasses = summary.passes.filter((p) => p.status === 'completed').map((p) => p.pass);
  const mainFactors = activeKinds.flatMap((kind) => {
    const factor = time[kind]?.environment;
    return factor === null || factor === undefined ? [] : [factor];
  });
  const environment =
    shardChecks === undefined
      ? [1, ...usedPasses].flatMap((pass) =>
          activeKinds.flatMap((kind) => {
            const factor = (pass === 1 ? time[kind] : (later.get(pass)?.[kind] ?? null))
              ?.environment;
            return factor === null || factor === undefined ? [] : [factor];
          }),
        )
      : // Merge (17-REQ-29): the factors of the shards, and of the merged main pass for split keys.
        [
          ...(splitKeys > 0 ? mainFactors : []),
          ...shardChecks
            .flatMap((shard) => shard.environment.map((f) => ({ ...f, shard: shard.shard })))
            .sort((a, b) => a.shard - b.shard || a.pass - b.pass || compareText(a.kind, b.kind)),
        ];
  // First in the warnings of the run (09-REQ-55); the report builder keeps it first.
  const methodOutdated =
    opts.mode === 'test'
      ? methodOutdatedWarning(
          outdated,
          approximateEntries,
          opts.toolVersion ?? null,
          opts.thresholdsCommand,
        )
      : null;
  if (methodOutdated !== null) warnings.unshift(methodOutdated);
  if (opts.mode === 'test') {
    const slow = environmentSlowWarning(environment);
    if (slow !== null) warnings.push(slow);
    const differ = workersDifferWarning(
      thresholds,
      workers,
      opts.workersCause ?? { cores: null },
      opts.source.shards ?? 1,
    );
    if (differ !== null) warnings.push(differ);
    // A failed step whose endpoints did not get slower (09-REQ-68), one warning per step.
    for (const { key, endpoints } of stepsOutsideRequests(aggregates, { perKey, environment })) {
      const step = perKey.step[key];
      const median = step?.checks.find((c) => c.rule === 'median');
      if (step?.baseline === null || step?.baseline === undefined || median === undefined) continue;
      warnings.push(
        stepOutsideRequestsWarning(key, endpoints, step.baseline.center, median.actual),
      );
    }
    if (mode === 'off') warnings.push(CONFIRMATION_OFF_WARNING);
    const notConfirmed = notConfirmedWarning(
      uniqueKeys(evaluated.filter((e) => e.confirmed.confirmation.status === 'not-confirmed')),
    );
    if (notConfirmed !== null) warnings.push(notConfirmed);
    // Checks left unresolved by a confirmation pass that started (09-REQ-51); a check that cannot
    // block gives no tool error.
    const unresolved = evaluated.flatMap(({ kind, key, confirmed }) => {
      const cause = confirmed.cause;
      if (confirmed.confirmation.status !== 'unresolved' || cause === null) return [];
      if (!keyQualifies(perKey[kind][key], cfg.gate)) return [];
      return [{ kind, key, cause }];
    });
    const passOf = (cause: UnresolvedCause): ConfirmationPassInput | undefined =>
      inputPasses.find((p) => p.pass === cause.pass && p.shard === cause.shard);
    // A confirmed regression wins over an unresolved confirmation (09-REQ-72, D-81): the status
    // is counted without this entry (unresolved checks are not in V), so the rule is not circular.
    const warn = failsAnyway({ status: statusNow(), gateEnabled: true });
    (warn ? warnings : toolErrors).push(
      ...confirmationIncompleteErrors(unresolved, maxPasses, passOf, warn),
    );
  }

  if (KINDS.every((kind) => Object.keys(byKind[kind]).length === 0)) {
    warnings.push({
      code: 'EVAL_NO_SAMPLES',
      message: 'The run recorded no samples, so nothing was checked.',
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
    status: statusNow(),
    gateEnabled: opts.mode === 'test',
    counts,
    environment,
    confirmation: summary,
    perKey,
    thresholdFiles,
    warnings,
    toolErrors,
  };
}

/**
 * The next confirmation pass and the checks due in it (09-REQ-49, 04-REQ-76), from the passes
 * evaluated so far (pass 1 is the main pass; a pass without data has an empty entry). Same logic
 * as evaluate(); checks: [] when no further pass is needed. `pending` are the checks exceeded in
 * every pass so far, also after the last confirmation pass (for the console line).
 */
export function dueChecks(
  passes: PassTable,
  thresholds: LoadedThresholds,
  cfg: ResolvedConfig,
  opts: Pick<EvaluateOptions, 'mode' | 'startedAt' | 'fatalToolError' | 'workers' | 'confirmation'>,
): { pass: number; checks: DueCheck[]; pending: DueCheck[] } {
  const method = cfg.thresholds.method;
  const numbers = Object.keys(passes).map(Number);
  const next = Math.max(0, ...numbers) + 1;
  const pending = pendingChecks(passes, thresholds, cfg, method, opts, dayOf(opts.startedAt));
  return {
    pass: next,
    checks: next > 1 + method.confirmationPasses ? [] : pending,
    pending,
  };
}
