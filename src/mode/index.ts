// Mode contract (01, chapter 4.2): the only place that names and parses the PW_PERF_*
// environment variables (01-REQ-05, 00 chapter 14.1). Pure: the caller passes the environment.
import type { ModeIssue, PerfMode, Result } from '../core/types/index.ts';

const MODES: readonly string[] = ['measure', 'test', 'thresholds', 'check'] satisfies PerfMode[];

function isPerfMode(value: string): value is PerfMode {
  return MODES.includes(value);
}

export interface PerfModeState {
  /**
   * `check`: a dry run, nothing is evaluated or written (04, chapter 4.11). `measure`: one pass and
   * a report without thresholds (20, D-88).
   */
  mode: PerfMode;
  /** PW_PERF_MAX_TESTS: measured tests a check runs, 1–1000 (04-REQ-49). */
  maxTests?: number;
  /** PW_PERF_PASSES: passes of a thresholds run (D-39), 3–1000; overrides run.passes.thresholds (D-61). */
  passes?: number;
  /** PW_PERF_CONFIRM=0|1: overrides run.confirm (03-REQ-31). */
  confirm?: boolean;
  /** PW_PERF_JOB_SUMMARY=0|1: overrides report.jobSummary, outside the report (19-REQ-12). */
  jobSummary?: boolean;
  /** PW_PERF_PASS=k/N: set by the first pass for passes 2…N (04-REQ-64). */
  pass?: { index: number; total: number };
  env?: string;
  /** PW_PERF_RUN_ID: shared by the main process, the workers and passes 2…N (04-REQ-60). */
  runId?: string;
  /** Internal PW_PERF_THRESHOLDS_DIR: thresholds.dir of the wizard's check (04-REQ-58). */
  thresholdsDir?: string;
  /**
   * Internal PW_PERF_BASELINE_WORKERS (01-REQ-44, D-61): workers of the thresholds run, read once
   * per run by withPerf() in the main process; 'none' without a number.
   */
  baselineWorkers?: number | 'none';
  prune?: boolean;
}

export type ModeEnv = Readonly<Record<string, string | undefined>>;

const MODE = 'PW_PERF_MODE';
const PASSES = 'PW_PERF_PASSES';
const PASS = 'PW_PERF_PASS';
const CONFIRM = 'PW_PERF_CONFIRM';
const JOB_SUMMARY = 'PW_PERF_JOB_SUMMARY';
/** Replaced by PW_PERF_PASSES (D-39); a set value is an error with a hint. */
const REPEAT = 'PW_PERF_REPEAT';
const ENV = 'PW_PERF_ENV';
const RUN_ID = 'PW_PERF_RUN_ID';
const THRESHOLDS_DIR = 'PW_PERF_THRESHOLDS_DIR';
const BASELINE_WORKERS = 'PW_PERF_BASELINE_WORKERS';
const PRUNE = 'PW_PERF_PRUNE';
const MAX_TESTS = 'PW_PERF_MAX_TESTS';
/** Variables of the wizard (04, chapter 4.10; D-43). */
const LANG = 'PW_PERF_LANG';
const DRY_RUN = 'PW_PERF_DRY_RUN';
const NO_TUTORIAL = 'PW_PERF_NO_TUTORIAL';

/** PW_PERF_MODE of the shard merge, for the binary only (17-REQ-12). */
const MERGE_MODE = 'merge';

/** True when the binary merges shard files instead of running the wizard (17-REQ-12). */
export function isMergeMode(env: ModeEnv): boolean {
  return read(env, MODE) === MERGE_MODE;
}

/**
 * The PW_PERF_* variables that belong to the test command and are ignored by the merge
 * (17-REQ-14, MERGE_ENV_IGNORED): their values as set, unset ones left out.
 */
export function mergeIgnoredEnv(env: ModeEnv): { env?: string; prune?: string; passes?: string } {
  const out: { env?: string; prune?: string; passes?: string } = {};
  const label = read(env, ENV);
  if (label !== undefined) out.env = label;
  const prune = read(env, PRUNE);
  if (prune !== undefined) out.prune = prune;
  const passes = read(env, PASSES);
  if (passes !== undefined) out.passes = passes;
  return out;
}

/** Name of the state directory of a check in the temporary directory (04-REQ-49, D-61). */
export function checkStateDirName(runId: string): string {
  return `playwright-performance-regression-${runId}.check`;
}

/** Default of PW_PERF_MAX_TESTS (04-REQ-49). */
export const DEFAULT_MAX_TESTS = 10;

const POSITIVE_INTEGER = /^[1-9][0-9]*$/u;
/** Minimum passes of a thresholds run (03-REQ-23, D-61). */
export const MIN_THRESHOLDS_PASSES = 3;
const ENV_LABEL = /^[a-z0-9-]{1,32}$/u;

/**
 * Number of passes from the text of PW_PERF_PASSES: an integer >= 1, else null. The upper bound
 * comes from the config schema (resolveConfig).
 */
export function parsePasses(text: string): number | null {
  return POSITIVE_INTEGER.test(text) ? Number(text) : null;
}

/** PW_PERF_PASS=k/N with 2 <= k <= N <= 1000 (01, chapter 6), else null. */
export function parsePass(text: string): { index: number; total: number } | null {
  const match = /^([1-9][0-9]*)\/([1-9][0-9]*)$/u.exec(text);
  if (match === null) return null;
  const index = Number(match[1]);
  const total = Number(match[2]);
  return index >= 2 && index <= total && total <= 1000 ? { index, total } : null;
}

/** Whether `text` is a valid environment label (PW_PERF_ENV; D-18). */
export function isEnvLabel(text: string): boolean {
  return ENV_LABEL.test(text);
}

/** Expected format of the passes of a thresholds run and of an environment label, for messages. */
export const PASSES_FORMAT = 'an integer from 3 to 1000, like "5"';
export const ENV_LABEL_FORMAT =
  'a label of lowercase letters, digits and "-" (at most 32 characters), like "staging"';

/**
 * Run id `YYYY-MM-DDTHH-MM-SS-xxxx`: start time in UTC and 4 random hex digits (04-REQ-10).
 * Generated by withPerf() in the main process, or by the reporter without PW_PERF_RUN_ID.
 */
export function generateRunId(date: Date, random: () => number): string {
  const time = date.toISOString().slice(0, 19).replaceAll(':', '-');
  const hex = Math.floor(random() * 0x10000)
    .toString(16)
    .padStart(4, '0');
  return `${time}-${hex}`;
}

/** An empty variable counts as unset (03, chapter 10). */
function read(env: ModeEnv, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

function invalid(name: string, expected: string, value: string, hint: string): ModeIssue {
  return {
    code: 'MODE_INVALID_VALUE',
    message: `${name}: expected ${expected}, got ${JSON.stringify(value)}`,
    hint,
  };
}

/**
 * PW_PERF_JOB_SUMMARY=0|1, or null when it is unset (19-REQ-12). Separate from readModeState for
 * the shard merge, which takes the other settings from the shard files (17-REQ-31).
 */
export function readJobSummary(env: ModeEnv): Result<boolean | null, ModeIssue> {
  const value = read(env, JOB_SUMMARY);
  if (value === undefined) return { ok: true, value: null };
  if (value === '0' || value === '1') return { ok: true, value: value === '1' };
  return {
    ok: false,
    issues: [
      invalid(
        JOB_SUMMARY,
        '"0" or "1"',
        value,
        `Set ${JOB_SUMMARY}=0 to leave the GitHub Actions job summary alone or ${JOB_SUMMARY}=1 to append the summary of the run to it, or unset it to use report.jobSummary from the config.`,
      ),
    ],
  };
}

/**
 * Perf mode state from the environment, or null when perf mode is off (no PW_PERF_MODE).
 * Invalid values are errors, never a silent "off" (01-REQ-27); all of them are reported.
 */
export function readModeState(env: ModeEnv): Result<PerfModeState | null, ModeIssue> {
  const mode = read(env, MODE);
  if (mode === undefined) return { ok: true, value: null };

  const issues: ModeIssue[] = [];
  if (mode === MERGE_MODE) {
    // The merge runs without tests, from the binary (17-REQ-12).
    issues.push(
      invalid(
        MODE,
        '"measure", "test", "thresholds" or "check"',
        mode,
        'merge runs without tests: PW_PERF_MODE=merge npx pw-perf',
      ),
    );
  } else if (!isPerfMode(mode)) {
    issues.push(
      invalid(
        MODE,
        '"measure", "test", "thresholds" or "check"',
        mode,
        `Set ${MODE} to measure, test, thresholds or check, or unset it to run without perf mode.`,
      ),
    );
  }
  const state: PerfModeState = {
    mode: isPerfMode(mode) ? mode : 'test',
  };

  const repeat = read(env, REPEAT);
  if (repeat !== undefined) {
    issues.push({
      code: 'MODE_INVALID_VALUE',
      message: `${REPEAT} is no longer supported, got ${JSON.stringify(repeat)}`,
      hint: `Renamed to ${PASSES}: the test command now runs once per pass. Use ${PASSES}=${repeat}.`,
    });
  }

  // From 2.0 only a thresholds run has a number of passes (03-REQ-23, D-61); a check ignores it.
  const passes = read(env, PASSES);
  if (passes !== undefined && state.mode === 'test') {
    issues.push({
      code: 'MODE_INVALID_VALUE',
      message: `${PASSES} applies only to the thresholds run since 2.0: the measurement run has 1 pass and up to 2 confirmation passes`,
      hint: `Remove ${PASSES} from the measurement command; ${CONFIRM}=0 turns the confirmation passes off.`,
    });
  } else if (passes !== undefined && state.mode === 'measure') {
    // One pass, always (20-REQ-03).
    issues.push({
      code: 'MODE_INVALID_VALUE',
      message: `${PASSES} applies only to the thresholds run: the measure-only run has 1 pass`,
      hint: `Remove ${PASSES} from the measure command.`,
    });
  } else if (passes !== undefined && state.mode === 'thresholds') {
    const parsed = parsePasses(passes);
    if (parsed !== null && parsed >= MIN_THRESHOLDS_PASSES && parsed <= 1000) state.passes = parsed;
    else {
      issues.push(
        invalid(
          PASSES,
          PASSES_FORMAT,
          passes,
          `Set at least 3 passes: the usual range of each key is learned from the differences between passes; or unset ${PASSES} to use run.passes.thresholds from the config.`,
        ),
      );
    }
  }

  const confirm = read(env, CONFIRM);
  if (confirm !== undefined) {
    if (confirm === '0' || confirm === '1') state.confirm = confirm === '1';
    else {
      issues.push(
        invalid(
          CONFIRM,
          '"0" or "1"',
          confirm,
          `Set ${CONFIRM}=0 to turn the confirmation passes off or ${CONFIRM}=1 to turn them on, or unset it to use run.confirm from the config.`,
        ),
      );
    }
  }

  const jobSummary = readJobSummary(env);
  if (!jobSummary.ok) issues.push(...jobSummary.issues);
  else if (jobSummary.value !== null) state.jobSummary = jobSummary.value;

  const pass = read(env, PASS);
  if (pass !== undefined) {
    const parsed = parsePass(pass);
    if (parsed !== null) state.pass = parsed;
    else {
      issues.push(
        invalid(
          PASS,
          '"k/N" with 2 <= k <= N, like "2/5"',
          pass,
          `${PASS} is set by the package for passes 2 and later; unset it.`,
        ),
      );
    }
  }

  const label = read(env, ENV);
  if (label !== undefined) {
    if (isEnvLabel(label)) state.env = label;
    else {
      issues.push(
        invalid(
          ENV,
          ENV_LABEL_FORMAT,
          label,
          `Fix the environment label, or unset ${ENV} to use run.env from the config.`,
        ),
      );
    }
  }

  const runId = read(env, RUN_ID);
  if (runId !== undefined) state.runId = runId;
  const thresholdsDir = read(env, THRESHOLDS_DIR);
  if (thresholdsDir !== undefined) state.thresholdsDir = thresholdsDir;
  // PW_PERF_MIN_SAMPLES of the 1.x wizard check is removed in 2.0 and ignored (D-61).
  const baseline = read(env, BASELINE_WORKERS);
  if (baseline !== undefined) {
    const parsed = baseline === 'none' ? 'none' : parsePasses(baseline);
    if (parsed !== null) state.baselineWorkers = parsed;
    else {
      issues.push(
        invalid(
          BASELINE_WORKERS,
          'an integer >= 1 or "none"',
          baseline,
          `${BASELINE_WORKERS} is set by the package from the thresholds files; unset it.`,
        ),
      );
    }
  }

  const maxTests = read(env, MAX_TESTS);
  if (maxTests !== undefined) {
    const parsed = parsePasses(maxTests);
    if (parsed !== null && parsed <= 1000) state.maxTests = parsed;
    else {
      issues.push(
        invalid(
          MAX_TESTS,
          'an integer from 1 to 1000, like "10"',
          maxTests,
          `Fix the number of tests a check runs, or unset ${MAX_TESTS} (default ${String(DEFAULT_MAX_TESTS)}).`,
        ),
      );
    }
  }

  const prune = read(env, PRUNE);
  if (prune !== undefined) {
    if (prune === '1') state.prune = true;
    else {
      issues.push(
        invalid(
          PRUNE,
          '"1"',
          prune,
          `Set ${PRUNE}=1 to remove unlocked entries not seen in the run, or unset it.`,
        ),
      );
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: state };
}

/** Variables for a child process that runs in the given mode (passes, 04-REQ-64); unset fields are left out. */
export function writeModeState(state: PerfModeState): Record<string, string> {
  const env: Record<string, string> = { [MODE]: state.mode };
  if (state.passes !== undefined) env[PASSES] = String(state.passes);
  if (state.confirm !== undefined) env[CONFIRM] = state.confirm ? '1' : '0';
  if (state.jobSummary !== undefined) env[JOB_SUMMARY] = state.jobSummary ? '1' : '0';
  if (state.pass !== undefined)
    env[PASS] = `${String(state.pass.index)}/${String(state.pass.total)}`;
  if (state.env !== undefined) env[ENV] = state.env;
  if (state.runId !== undefined) env[RUN_ID] = state.runId;
  if (state.thresholdsDir !== undefined) env[THRESHOLDS_DIR] = state.thresholdsDir;
  if (state.baselineWorkers !== undefined) env[BASELINE_WORKERS] = String(state.baselineWorkers);
  if (state.prune === true) env[PRUNE] = '1';
  if (state.maxTests !== undefined) env[MAX_TESTS] = String(state.maxTests);
  return env;
}

/**
 * The passes override of the mode state (03-REQ-07): PW_PERF_PASS=k/N in passes 2…N of a
 * thresholds run, so every pass has the same snapshot, else PW_PERF_PASSES. Only a thresholds run
 * has a number of passes (D-61): in a test run PW_PERF_PASS marks a confirmation pass (04-REQ-76).
 */
export function passesOverride(state: PerfModeState): { passes?: number } {
  if (state.mode !== 'thresholds') return {};
  if (state.pass !== undefined) return { passes: state.pass.total };
  return state.passes === undefined ? {} : { passes: state.passes };
}

export interface InitEnv {
  /** PW_PERF_LANG: the wizard language without the question of step 0 (04-REQ-43). */
  lang?: string;
  /** PW_PERF_DRY_RUN=1: only the planned changes, nothing written (04-REQ-37). */
  dryRun: boolean;
  /** PW_PERF_NO_TUTORIAL=1: only the manual setup steps (04-REQ-45). */
  noTutorial: boolean;
}

function readFlag(env: ModeEnv, name: string, hint: string, issues: ModeIssue[]): boolean {
  const value = read(env, name);
  if (value === undefined) return false;
  if (value === '1') return true;
  issues.push(invalid(name, '"1"', value, hint));
  return false;
}

/**
 * The variables of the wizard (04, chapter 4.10; D-43). `languages` are the wizard languages; an
 * unknown PW_PERF_LANG lists them. Invalid values are errors (01-REQ-27), all reported at once.
 */
export function readInitEnv(
  env: ModeEnv,
  languages: readonly string[],
): Result<InitEnv, ModeIssue> {
  const issues: ModeIssue[] = [];
  const state: InitEnv = {
    dryRun: readFlag(
      env,
      DRY_RUN,
      `Set ${DRY_RUN}=1 to only see the planned changes, or unset it.`,
      issues,
    ),
    noTutorial: readFlag(
      env,
      NO_TUTORIAL,
      `Set ${NO_TUTORIAL}=1 to print only the manual setup steps, or unset it.`,
      issues,
    ),
  };
  const lang = read(env, LANG);
  if (lang !== undefined) {
    const code = lang.toLowerCase();
    if (languages.includes(code)) state.lang = code;
    else
      issues.push(
        invalid(
          LANG,
          `one of ${languages.join(', ')}`,
          lang,
          `Set ${LANG} to one of ${languages.join(', ')}, or unset it to choose in the wizard.`,
        ),
      );
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: state };
}

/** CI detection of the default console reporter (04-REQ-32), the same as Playwright's own. */
export function isCiEnv(env: ModeEnv): boolean {
  return read(env, 'CI') !== undefined;
}

export { argvWarnings } from './argv-warnings.ts';
export type { ArgvWarnings } from './argv-warnings.ts';
export {
  configArgument,
  lastWorkersFlag,
  testArgsFromArgv,
  testFilters,
} from './playwright-args.ts';

/** Name of the run id variable, for the main process of the environment mode (04-REQ-60). */
export const RUN_ID_ENV = RUN_ID;
/** Name of the internal thresholds directory variable of the wizard's check (04-REQ-58). */
export const THRESHOLDS_DIR_ENV = THRESHOLDS_DIR;
/** Name of the internal variable of the baseline workers (01-REQ-44). */
export const BASELINE_WORKERS_ENV = BASELINE_WORKERS;
/** Name of the pass variable, set for the processes of passes 2…N (04-REQ-64). */
export const PASS_ENV = PASS;
export {
  ancestorScript,
  parseProcessTable,
  passCommand,
  runShape,
  scriptEnv,
} from './pass-command.ts';
export type { ProcessRow } from './pass-command.ts';
export type { PassCommand, RunShape } from './pass-command.ts';
