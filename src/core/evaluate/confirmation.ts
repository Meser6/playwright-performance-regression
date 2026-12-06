// Confirmation in this run: 3 observations (09, chapter 5.7; D-59, ADR-0016). An exceedance of a
// time rule in the main pass fails the run only when it repeats in every confirmation pass, each
// evaluated on its own with the same baseline and its own environment factor. Pure: the reporter
// runs the passes and passes their data in (09-REQ-49).
import { countPhrase, listPhrase } from '../describe/text.ts';
import type { ResolvedConfig } from '../config/index.ts';
import type { MethodSettings, PassData, PassKeys } from '../stats/index.ts';
import type {
  CheckConfirmation,
  ConfirmationPass,
  ConfirmationSummary,
  Issue,
  Kind,
  PassObservation,
  ThresholdsEntry,
} from '../types/index.ts';
import { KINDS } from '../types/index.ts';
import { compareText } from './files.ts';
import { isMuteActive, keyMuting } from './muting.ts';
import { evaluateKindTime } from './tolerance.ts';
import {
  failedOnlyHereHint,
  passCause,
  unresolvedEnding,
  unresolvedHint,
  unresolvedKind,
} from './unresolved.ts';
import type { UnresolvedKind } from './unresolved.ts';
import type {
  EnvironmentFactor,
  KindTimeEvaluation,
  TimeCheck,
  TimeEntry,
  TimeKeyInput,
} from './tolerance.ts';
import type { LoadedThresholds, LoadedThresholdsFile } from './types.ts';

/** Per-pass data of the passes evaluated so far, by pass, kind and key (09, chapter 10). */
export type PassTable = Record<number, PassKeys>;

/** A pass used as confirmation as the reporter knows it (09-REQ-50); keys and exceeded come from the evaluation. */
export type ConfirmationPassInput = Omit<ConfirmationPass, 'keys' | 'exceeded' | 'cause'> & {
  /** Exit code of the pass process: the cause `no-results` of a pass without data (09-REQ-72). */
  exitCode?: number | null;
  /**
   * ConfirmationPass.cause (02-REQ-48): set by the reporter for a pass that was not measured
   * (04-REQ-81) and kept from the files of the shards (17-REQ-29); else from status and exitCode.
   */
  cause?: ConfirmationPass['cause'];
  /** A pass of a shard in the merge (17-REQ-29): its counts as the shard decided them. */
  keys?: number;
  exceeded?: number;
};

/** EvaluateOptions.confirmation (09-REQ-49, 09-REQ-52). */
export interface ConfirmationOptions {
  /** run.confirm. */
  enabled: boolean;
  /**
   * Test run: the confirmation passes the reporter started (extra: true). Thresholds run and a
   * test run with planned passes: passes 2 … min(N, 1 + confirmationPasses) (extra: false,
   * 09-REQ-15). Sorted by shard, then pass.
   */
  passes: ConfirmationPassInput[];
}

export type ConfirmationMode = ConfirmationSummary['mode'];
export type ConfirmationStatus = CheckConfirmation['status'];

/** Worst status first (09-REQ-50): a key counts once, by the worst status of its time checks. */
const STATUS_ORDER: readonly ConfirmationStatus[] = [
  'confirmed',
  'single-pass',
  'unresolved',
  'not-confirmed',
  'not-exceeded',
];

/** The worse of two confirmation statuses (09-REQ-50). */
export function worseConfirmation(
  a: ConfirmationStatus,
  b: ConfirmationStatus,
): ConfirmationStatus {
  return STATUS_ORDER.indexOf(b) < STATUS_ORDER.indexOf(a) ? b : a;
}

/** Mode of the confirmation (09-REQ-50): off, extra passes of a test run or passes of the run. */
export function confirmationMode(
  mode: 'test' | 'thresholds',
  confirmation: Pick<ConfirmationOptions, 'enabled' | 'passes'>,
): ConfirmationMode {
  if (!confirmation.enabled) return 'off';
  if (mode === 'thresholds' || confirmation.passes.some((p) => !p.extra)) return 'run-passes';
  return 'extra-passes';
}

/**
 * Passes that must all be exceeded (09-REQ-49): 1 + confirmationPasses with extra passes; with the
 * passes of the run 1 + their number (min(N, 1 + confirmationPasses), 09-REQ-15).
 */
export function requiredPasses(
  mode: ConfirmationMode,
  confirmationPasses: number,
  runPasses: number,
): number {
  if (mode === 'off') return 1;
  return mode === 'extra-passes' ? 1 + confirmationPasses : 1 + runPasses;
}

/** "confirmation 1 of 2" for pass 2 of a test run with 2 confirmation passes (04-REQ-76). */
export function confirmationLabel(pass: number, maxPasses: number): string {
  return `confirmation ${String(pass - 1)} of ${String(maxPasses)}`;
}

/**
 * An informational check (09-REQ-70, D-78): the median rule of a key with an approximate baseline
 * from 1.x. It never blocks, never starts a confirmation pass and is never unresolved.
 */
export function isInformational(
  check: { rule: string },
  baseline: { approximate: boolean } | null | undefined,
): boolean {
  return check.rule === 'median' && baseline?.approximate === true;
}

/** A key's entry may block the run (09-REQ-13, step 2): not on warn-only defaults, not muted. */
export function keyQualifies(
  file: LoadedThresholdsFile,
  key: string,
  gate: ResolvedConfig['gate'],
  runDay: string,
): boolean {
  const entries = file.status === 'loaded' ? file.file.entries : {};
  const entry = Object.hasOwn(entries, key) ? entries[key] : undefined;
  if (entry === undefined) return gate.defaultThresholds !== 'warn';
  return !isMuteActive(keyMuting(entry, runDay));
}

/** Inputs of the time rules of one kind in one pass. */
export interface KindTimeContext {
  kind: Kind;
  file: LoadedThresholdsFile;
  cfg: ResolvedConfig;
  method: MethodSettings;
  workers: number;
}

/**
 * What the time rules read of an entry (02-REQ-45): an approximate baseline gets the branch of
 * its reconstruction, known only while a 1.x file is converted in memory (09-REQ-48).
 */
function timeEntry(entry: ThresholdsEntry, smallSample: boolean | null): TimeEntry {
  const baseline = entry.baseline;
  return {
    baseline:
      baseline === undefined
        ? null
        : 'approximate' in baseline
          ? { ...baseline, smallSample }
          : baseline,
    maxMedian: entry.maxMedian ?? null,
  };
}

/**
 * Time rules of one kind in one pass (09-REQ-43…45) from its per-pass data: the factor of the
 * kind in that pass and the checks of the keys with data. `singlePass` is the main pass with
 * confirmation off (09-REQ-52). Null for an invalid thresholds file.
 */
export function kindTimeInPass(
  ctx: KindTimeContext,
  pass: number,
  data: Readonly<Record<string, PassData>>,
  singlePass: boolean,
  /** Keys of the run: a key without data in the pass keeps its baseline values (09-REQ-48). */
  runKeys: readonly string[] = [],
): KindTimeEvaluation | null {
  const { file, cfg, kind } = ctx;
  if (file.status === 'invalid') return null;
  const loaded = file.status === 'loaded' ? file.file : null;
  const entries = loaded?.entries ?? {};
  const rows = file.status === 'loaded' ? file.rows : undefined;
  const keys: Record<string, TimeKeyInput> = {};
  const names = [...new Set([...runKeys, ...Object.keys(data)])];
  for (const key of names) {
    const passData = Object.hasOwn(data, key) ? (data[key] ?? null) : null;
    const entry = Object.hasOwn(entries, key) ? entries[key] : undefined;
    keys[key] = {
      entry: entry === undefined ? null : timeEntry(entry, rows?.[key]?.smallSample ?? null),
      pass: passData,
    };
  }
  return evaluateKindTime({
    kind,
    pass,
    enabled: cfg.checks.time.median.enabled,
    singlePass,
    defaultLimit: cfg.checks.time.median.limit[kind],
    typicalSpread: loaded?.typicalSpread ?? null,
    method: ctx.method,
    workers: { baseline: loaded?.generated?.workers ?? null, run: ctx.workers },
    keys,
  });
}

/** An exceedance of a time check in its pass (09-REQ-43, 09-REQ-44). */
export function timeExceeded(check: Pick<TimeCheck, 'actual' | 'limit' | 'tolerance'>): boolean {
  return check.tolerance?.exceeded ?? check.actual > check.limit;
}

export function observation(check: TimeCheck): PassObservation {
  return {
    pass: check.pass,
    actual: check.actual,
    limit: check.limit,
    factor: check.tolerance?.factor ?? null,
    n: check.n,
    exceeded: timeExceeded(check),
  };
}

function emptyObservation(pass: number): PassObservation {
  return { pass, actual: null, limit: null, factor: null, n: 0, exceeded: null };
}

/** A confirmation pass with the time evaluation of its data; time null without data. */
export interface EvaluatedPass {
  pass: number;
  shard: number | null;
  status: ConfirmationPass['status'];
  time: Record<Kind, KindTimeEvaluation | null> | null;
}

/** Why a check stayed unresolved: the pass it could not be evaluated in (09-REQ-51). */
export interface UnresolvedCause {
  pass: number;
  shard: number | null;
  status: ConfirmationPass['status'];
}

/** Confirmation of one time check (09-REQ-49) and, when unresolved, its cause. */
export interface ConfirmedCheck {
  confirmation: CheckConfirmation;
  cause: UnresolvedCause | null;
}

/**
 * Confirmation of one time check (09-REQ-49): the main pass, then every pass in which the check
 * was due, until it is no longer exceeded or cannot be evaluated. `passes` are the confirmation
 * passes in order; `qualified` checks start passes, the others are evaluated only in passes
 * started for other checks and stay `single-pass` without any. An `informational` check of a test
 * run (09-REQ-70) stays `single-pass` also when such a pass gave no value for it.
 */
export function confirmCheck(
  main: TimeCheck,
  kind: Kind,
  key: string,
  passes: readonly EvaluatedPass[],
  opts: { mode: ConfirmationMode; required: number; qualified: boolean; informational?: boolean },
): ConfirmedCheck {
  const first = observation(main);
  const shard = passes[0]?.shard ?? null;
  const result = (
    status: ConfirmationStatus,
    list: [PassObservation, ...PassObservation[]],
    required: number,
    cause: UnresolvedCause | null = null,
  ): ConfirmedCheck => ({
    confirmation: {
      status,
      required,
      exceeded: list.filter((o) => o.exceeded === true).length,
      passes: list,
      shard: status === 'not-exceeded' ? null : shard,
    },
    cause,
  });
  if (first.exceeded !== true) {
    return {
      confirmation: {
        status: 'not-exceeded',
        required: opts.required,
        exceeded: 0,
        passes: [first],
        shard: null,
      },
      cause: null,
    };
  }
  if (opts.mode === 'off') return result('single-pass', [first], 1);
  if (passes.length === 0) {
    // No pass to confirm in: a check that could block was never confirmed (09-REQ-51, e.g. a
    // tool error of the main pass); one that cannot block is a single observation (09-REQ-49).
    if (opts.mode === 'run-passes' && opts.required === 1) return result('single-pass', [first], 1);
    return opts.qualified || opts.mode === 'run-passes'
      ? result('unresolved', [first], opts.required)
      : result('single-pass', [first], 1);
  }
  // Never unresolved (09-REQ-70 point 3): without a value in every pass it stays single-pass.
  const keep = opts.informational === true && opts.mode === 'extra-passes';
  const list: [PassObservation, ...PassObservation[]] = [first];
  for (const pass of passes) {
    const check =
      pass.status === 'completed'
        ? pass.time?.[kind]?.perKey[key]?.checks.find((c) => c.rule === main.rule)
        : undefined;
    if (check === undefined) {
      if (keep) return result('single-pass', [first], 1);
      list.push(emptyObservation(pass.pass));
      return result('unresolved', list, opts.required, {
        pass: pass.pass,
        shard: pass.shard,
        status: pass.status,
      });
    }
    const obs = observation(check);
    list.push(obs);
    if (obs.exceeded !== true) return result('not-confirmed', list, opts.required);
  }
  if (list.length >= opts.required) return result('confirmed', list, opts.required);
  return keep ? result('single-pass', [first], 1) : result('unresolved', list, opts.required);
}

/** One time check due in the next confirmation pass (09-REQ-49). */
export interface DueCheck {
  kind: Kind;
  key: string;
  rule: 'median' | 'maxMedian';
  /** actual / limit in the last evaluated pass, for the order of the console line (04-REQ-76). */
  ratio: number;
}

/** Options of dueChecks: the subset of EvaluateOptions it reads. */
export interface DueOptions {
  mode: 'test' | 'thresholds';
  startedAt: string;
  fatalToolError: boolean;
  workers?: number;
  confirmation: Pick<ConfirmationOptions, 'enabled'>;
}

/**
 * The time checks still pending after the passes evaluated so far (09-REQ-49): exceeded in the
 * main pass (pass 1) on a key that may block and exceeded again in every later pass of `passes`;
 * a pass without data has an empty entry and drops every check. Same logic as evaluate().
 */
export function pendingChecks(
  passes: PassTable,
  thresholds: LoadedThresholds,
  cfg: ResolvedConfig,
  method: MethodSettings,
  opts: DueOptions,
  runDay: string,
): DueCheck[] {
  const numbers = Object.keys(passes)
    .map(Number)
    .sort((a, b) => a - b);
  if (opts.mode !== 'test' || !opts.confirmation.enabled || opts.fatalToolError) return [];
  const kinds = KINDS.filter((kind) =>
    kind === 'step' ? cfg.measure.steps.enabled : cfg.measure.api,
  );
  if (kinds.some((kind) => thresholds[kind].status === 'invalid')) return [];
  let pending: DueCheck[] = [];
  for (const pass of numbers) {
    const data = passes[pass] ?? { api: {}, step: {} };
    const next: DueCheck[] = [];
    for (const kind of kinds) {
      const ctx: KindTimeContext = {
        kind,
        file: thresholds[kind],
        cfg,
        method,
        workers: opts.workers ?? 1,
      };
      const time = kindTimeInPass(ctx, pass, data[kind], false);
      if (time === null) continue;
      for (const key of Object.keys(time.perKey).sort(compareText)) {
        const timed = time.perKey[key];
        for (const check of timed?.checks ?? []) {
          if (!timeExceeded(check)) continue;
          // An informational check starts no pass (09-REQ-70 point 3).
          if (isInformational(check, timed?.baseline)) continue;
          const due = { kind, key, rule: check.rule, ratio: check.actual / check.limit };
          if (pass === 1) {
            if (keyQualifies(thresholds[kind], key, cfg.gate, runDay)) next.push(due);
          } else if (
            pending.some((p) => p.kind === kind && p.key === key && p.rule === check.rule)
          ) {
            next.push(due);
          }
        }
      }
    }
    pending = next;
  }
  return pending;
}

interface KeyRef {
  kind: Kind;
  key: string;
}

function counts(keys: readonly KeyRef[]): Partial<Record<Kind, number>> {
  const out: Partial<Record<Kind, number>> = {};
  for (const { kind } of keys) out[kind] = (out[kind] ?? 0) + 1;
  return out;
}

function sortRefs(keys: readonly KeyRef[]): KeyRef[] {
  return [...keys].sort((a, b) =>
    a.kind === b.kind ? compareText(a.key, b.key) : a.kind === 'api' ? -1 : 1,
  );
}

/** EVAL_NOT_CONFIRMED (09-REQ-53): one warning with the not confirmed keys. */
export function notConfirmedWarning(keys: readonly KeyRef[]): Issue | null {
  if (keys.length === 0) return null;
  const sorted = sortRefs(keys);
  const verb = keys.length === 1 ? 'was' : 'were';
  return {
    code: 'EVAL_NOT_CONFIRMED',
    message: `${countPhrase(counts(sorted))} ${verb} slower than usual in the main pass but not in the confirmation passes (not confirmed, probably chance): ${listPhrase(sorted.map((k) => k.key))}.`,
    hint: 'Nothing to do: a real slowdown repeats in every pass. If the same endpoint shows up again in the next runs, look at it in the report.',
  };
}

/** EVAL_CONFIRMATION_OFF (09-REQ-52). */
export const CONFIRMATION_OFF_WARNING: Issue = {
  code: 'EVAL_CONFIRMATION_OFF',
  message:
    'Confirmation passes are off (run.confirm: false or PW_PERF_CONFIRM=0): a slowdown seen in one pass is reported as a warning and does not fail the run.',
  hint: 'Turn them on again (run.confirm: true) unless the tests must not run twice; without confirmation a single pass gives a false alarm in almost every run.',
};

/** Where a confirmation pass ran: `confirmation pass 1 of 2`, `… of shard 1` (17-REQ-29). */
function passWhere(pass: number, shard: number | null, maxPasses: number): string {
  const label = confirmationLabel(pass, maxPasses).replace('confirmation', 'confirmation pass');
  return shard === null ? label : `${label} of shard ${String(shard)}`;
}

/**
 * EVAL_CONFIRMATION_INCOMPLETE (09-REQ-51, 09-REQ-72): one entry per shard, pass and cause, in
 * pass order, with the end of the message and the hint of the cause. `warn`: the run fails anyway
 * (failsAnyway), so the entries are warnings with " The run fails anyway; …" (09-REQ-72 point 3).
 */
export function confirmationIncompleteErrors(
  unresolved: readonly (KeyRef & { cause: UnresolvedCause })[],
  maxPasses: number,
  passOf: (cause: UnresolvedCause) => ConfirmationPassInput | undefined,
  warn = false,
): Issue[] {
  const groups = new Map<
    string,
    {
      cause: UnresolvedCause;
      kind: UnresolvedKind;
      pass: Pick<ConfirmationPass, 'cause' | 'failedOnlyHere'>;
      keys: KeyRef[];
    }
  >();
  for (const item of unresolved) {
    const input = passOf(item.cause);
    const pass = {
      cause: passCause(input ?? { status: item.cause.status }),
      failedOnlyHere: input?.failedOnlyHere ?? 0,
    };
    const kind = unresolvedKind(pass);
    const id = `${String(item.cause.shard)}\u0000${String(item.cause.pass)}\u0000${kind}`;
    const group = groups.get(id) ?? { cause: item.cause, kind, pass, keys: [] };
    if (!group.keys.some((k) => k.kind === item.kind && k.key === item.key)) {
      group.keys.push({ kind: item.kind, key: item.key });
    }
    groups.set(id, group);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        (a.cause.shard ?? 0) - (b.cause.shard ?? 0) ||
        a.cause.pass - b.cause.pass ||
        UNRESOLVED_ORDER.indexOf(a.kind) - UNRESOLVED_ORDER.indexOf(b.kind),
    )
    .map(({ cause, kind, pass, keys }) => {
      const sorted = sortRefs(keys);
      const where = passWhere(cause.pass, cause.shard, maxPasses);
      const anyway = warn
        ? ` The run fails anyway; ${sorted.length === 1 ? 'it may' : 'they may'} be slower too.`
        : '';
      return {
        code: 'EVAL_CONFIRMATION_INCOMPLETE',
        message: `${countPhrase(counts(sorted))} slower than usual in the main pass could not be confirmed: ${where} ${unresolvedEnding(kind, pass, sorted)}: ${listPhrase(sorted.map((k) => k.key))}.${anyway}`,
        hint: unresolvedHint(kind, pass),
      };
    });
}

/** Order of the causes in one pass (09-REQ-72 point 4, the table). */
const UNRESOLVED_ORDER: readonly UnresolvedKind[] = [
  'tests-failed',
  'not-called',
  'no-results',
  'interrupted',
  'spawn-failed',
  'setup-failed',
  'tests-not-run',
  'no-samples',
];

/**
 * Tests that passed earlier and failed in a later pass (09-REQ-51, 10-REQ-15, D-85): `<file> ›
 * <title>` sorted by file and title, at most 5, and "its"/"their" by the number.
 */
export function failedTestsText(tests: readonly { file: string; title: string }[]): {
  their: string;
  list: string;
} {
  const names = [...new Set(tests.map((t) => `${t.file} › ${t.title}`))].sort(compareText);
  return { their: tests.length === 1 ? 'its' : 'their', list: listPhrase(names, 5) };
}

/** TESTS_FAILED_IN_CONFIRMATION (09-REQ-51): tests passed in the main pass, failed in a confirmation pass. */
export function failedInConfirmationWarning(
  pass: number,
  maxPasses: number,
  tests: readonly { file: string; title: string }[],
  shard: number | null = null,
): Issue | null {
  if (tests.length === 0) return null;
  const { their, list } = failedTestsText(tests);
  const where = `${shard === null ? '' : `shard ${String(shard)}: `}${confirmationLabel(pass, maxPasses).replace('confirmation', 'confirmation pass')}`;
  const n = tests.length;
  return {
    code: 'TESTS_FAILED_IN_CONFIRMATION',
    message: `${String(n)} ${n === 1 ? 'test' : 'tests'} passed in the main pass but failed in ${where}; ${their} samples are not used to confirm slowdowns: ${list}.`,
    hint: failedOnlyHereHint(n),
  };
}

/** Summary of the run (09-REQ-50) from the confirmations of all time checks. */
export function confirmationSummary(
  mode: ConfirmationMode,
  maxPasses: number,
  passes: readonly ConfirmationPassInput[],
  checks: readonly (KeyRef & { confirmation: CheckConfirmation })[],
): ConfirmationSummary {
  const worst = new Map<string, ConfirmationStatus>();
  for (const { kind, key, confirmation } of checks) {
    const id = `${kind}\u0000${key}`;
    const previous = worst.get(id);
    worst.set(
      id,
      previous === undefined
        ? confirmation.status
        : worseConfirmation(previous, confirmation.status),
    );
  }
  const statuses = [...worst.values()];
  const count = (status: ConfirmationStatus): number => statuses.filter((s) => s === status).length;
  const exceededInMainPass = statuses.filter((s) => s !== 'not-exceeded').length;
  // The passes of the shards stay in a merge, also without an exceedance there (17-REQ-29).
  const fromShards = passes.some((p) => p.keys !== undefined);
  const used = mode === 'off' || (exceededInMainPass === 0 && !fromShards) ? [] : passes;
  return {
    mode,
    maxPasses,
    passes: used.map((input) => {
      const { keys, exceeded, exitCode: _exitCode, ...pass } = input;
      const due = new Set<string>();
      const again = new Set<string>();
      for (const { kind, key, confirmation } of checks) {
        if (confirmation.shard !== pass.shard && confirmation.shard !== null) continue;
        const obs = confirmation.passes.find((o) => o.pass === pass.pass);
        if (obs === undefined) continue;
        due.add(`${kind}\u0000${key}`);
        if (obs.exceeded === true) again.add(`${kind}\u0000${key}`);
      }
      return {
        pass: pass.pass,
        shard: pass.shard,
        extra: pass.extra,
        status: pass.status,
        keys: keys ?? due.size,
        exceeded: exceeded ?? again.size,
        tests: pass.tests === null ? null : { ...pass.tests },
        failedOnlyHere: pass.failedOnlyHere,
        cause: passCause(input),
        startedAt: pass.startedAt,
        finishedAt: pass.finishedAt,
      };
    }),
    exceededInMainPass,
    confirmed: count('confirmed'),
    notConfirmed: count('not-confirmed'),
    unresolved: count('unresolved'),
    singlePass: count('single-pass'),
  };
}

/** A time check decided in a shard, with its confirmation (17-REQ-28); no `blocking`. */
export interface ShardTimeCheck extends TimeCheck {
  confirmation: CheckConfirmation;
}

/** What a shard of a test run decided on its own keys (17-REQ-28, 09 chapter 10). */
export interface ShardTimeChecks {
  shard: number;
  /** Time checks by kind and key, in rule order. */
  timeChecks: Record<Kind, Record<string, ShardTimeCheck[]>>;
  /** Environment factors of the passes of the shard. */
  environment: EnvironmentFactor[];
  /** Confirmation passes of the shard. */
  confirmation: ConfirmationPass[];
}

/**
 * Why a check of a shard stayed unresolved (09-REQ-51): the first confirmation pass without an
 * evaluation; null when the shard started none (a tool error of its main pass, reported by it).
 */
function shardCause(
  confirmation: CheckConfirmation,
  passes: readonly ConfirmationPassInput[],
): UnresolvedCause | null {
  if (confirmation.status !== 'unresolved' || confirmation.shard === null) return null;
  const shard = confirmation.shard;
  const empty = confirmation.passes.find((o) => o.pass > 1 && o.actual === null);
  const last = Math.max(...confirmation.passes.map((o) => o.pass));
  const pass = empty?.pass ?? last + 1;
  const found = passes.find((p) => p.pass === pass && p.shard === shard);
  return found === undefined ? null : { pass, shard, status: found.status };
}

/**
 * Time checks of one kind in the merge of a sharded test run (17-REQ-29): a rule decided in one
 * shard keeps the check of that shard; a split key (the rule in the time checks of ≥ 2 shards) is
 * evaluated on the merged main pass: not exceeded there gives not-exceeded, exceeded the status of
 * the shard with the worst one (tie: the lowest shard; no shard exceeded: not-confirmed) with the
 * merged main pass as the first observation. Rules no shard decided are left out.
 */
export function mergeShardChecks(
  kind: Kind,
  merged: KindTimeEvaluation | null,
  shards: readonly ShardTimeChecks[],
  passes: readonly ConfirmationPassInput[],
): { checks: Map<string, TimeCheck[]>; confirmed: Map<string, ConfirmedCheck>; split: number } {
  const byKey = new Map<
    string,
    Map<TimeCheck['rule'], { shard: number; check: ShardTimeCheck }[]>
  >();
  for (const shard of [...shards].sort((a, b) => a.shard - b.shard)) {
    for (const [key, list] of Object.entries(shard.timeChecks[kind])) {
      const rules = byKey.get(key) ?? new Map();
      byKey.set(key, rules);
      for (const check of list) {
        const found = rules.get(check.rule) ?? [];
        found.push({ shard: shard.shard, check });
        rules.set(check.rule, found);
      }
    }
  }
  const checks = new Map<string, TimeCheck[]>();
  const confirmed = new Map<string, ConfirmedCheck>();
  let split = 0;
  for (const key of [...byKey.keys()].sort(compareText)) {
    const rules = byKey.get(key) ?? new Map();
    const out: TimeCheck[] = [];
    for (const rule of ['median', 'maxMedian'] as const) {
      const list = rules.get(rule);
      if (list === undefined || list.length === 0) continue;
      const id = `${key}\u0000${rule}`;
      const main = merged?.perKey[key]?.checks.find((c) => c.rule === rule);
      if (list.length === 1 || main === undefined) {
        // One shard decided; a split key without a merged check keeps its worst shard.
        const pick = worstShardCheck(list);
        const { confirmation, ...check } = pick.check;
        out.push(check);
        confirmed.set(id, { confirmation, cause: shardCause(confirmation, passes) });
        continue;
      }
      split += 1;
      out.push(main);
      const first = observation(main);
      if (first.exceeded !== true) {
        const required = list[0]?.check.confirmation.required ?? 1;
        confirmed.set(id, {
          confirmation: {
            status: 'not-exceeded',
            required,
            exceeded: 0,
            passes: [first],
            shard: null,
          },
          cause: null,
        });
        continue;
      }
      const worst = worstShardCheck(list).check.confirmation;
      const status = worst.status === 'not-exceeded' ? 'not-confirmed' : worst.status;
      const later = worst.status === 'not-exceeded' ? [] : worst.passes.slice(1);
      const list2: [PassObservation, ...PassObservation[]] = [first, ...later];
      const confirmation: CheckConfirmation = {
        status,
        required: worst.required,
        exceeded: list2.filter((o) => o.exceeded === true).length,
        passes: list2,
        shard: worst.status === 'not-exceeded' ? null : worst.shard,
      };
      confirmed.set(id, { confirmation, cause: shardCause(confirmation, passes) });
    }
    if (out.length > 0) checks.set(key, out);
  }
  return { checks, confirmed, split };
}

/** The check of the shard with the worst confirmation status; tie: the lowest shard (17-REQ-29). */
function worstShardCheck(list: readonly { shard: number; check: ShardTimeCheck }[]): {
  shard: number;
  check: ShardTimeCheck;
} {
  let worst = list[0];
  if (worst === undefined) throw new Error('worstShardCheck of no check');
  for (const item of list.slice(1)) {
    const status = item.check.confirmation.status;
    if (
      worseConfirmation(worst.check.confirmation.status, status) !== worst.check.confirmation.status
    ) {
      worst = item;
    }
  }
  return worst;
}
