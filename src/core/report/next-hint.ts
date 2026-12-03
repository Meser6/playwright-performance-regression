// The `Next:` hint after a run (09-REQ-32) and the commands it names (D-35, 04-REQ-55). Pure:
// the reporter reads the environment and the files and passes them in.
import type { RunReport } from '../types/index.ts';

export type PerfMode = 'test' | 'thresholds' | 'check';
export type PackageManager = 'npm' | 'pnpm' | 'yarn';

/** `PW_PERF_MODE=<mode>[ PW_PERF_ENV=<env>] C`, with `npx cross-env` on win32 (04-REQ-55). */
export function perfCommand(
  mode: PerfMode,
  env: string | null,
  command: string,
  platform: string,
): string {
  const vars = `PW_PERF_MODE=${mode}${env === null ? '' : ` PW_PERF_ENV=${env}`}`;
  return `${platform === 'win32' ? 'npx cross-env ' : ''}${vars} ${command}`;
}

/** `npm run S`, `pnpm run S` or `yarn S` (04-REQ-55). */
export function scriptCommand(pm: PackageManager, script: string): string {
  return pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`;
}

/** `npx playwright test`, `pnpm exec playwright test` or `yarn playwright test`. */
export function plainCommand(pm: PackageManager): string {
  return pm === 'pnpm'
    ? 'pnpm exec playwright test'
    : pm === 'yarn'
      ? 'yarn playwright test'
      : 'npx playwright test';
}

/** A word as typed in a shell: quoted when it has blanks or shell characters (display only). */
export function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replace(/'/gu, `'\\''`)}'`;
}

/**
 * The test command as the user types it (04-REQ-64, 04-D-51): `npm run <script>` (pnpm, yarn) or
 * `npx playwright test` (…), then the words the user added; no absolute paths.
 */
export function userCommand(
  pm: PackageManager,
  script: string | null,
  tail: readonly string[],
): string {
  const head = script === null ? plainCommand(pm) : scriptCommand(pm, script);
  return [head, ...tail.map(shellWord)].join(' ');
}

export interface CommandContext {
  /** Environment label of the run. */
  env: string | null;
  /** npm_lifecycle_event and npm_lifecycle_script (npm, pnpm and yarn set them in scripts). */
  lifecycleEvent: string | null;
  lifecycleScript: string | null;
  /** npm_config_user_agent, e.g. "pnpm/9.0.0 npm/? node/v22". */
  userAgent: string | null;
  /** Lock files next to the nearest package.json. */
  lockFiles: { pnpm: boolean; yarn: boolean };
  /** `scripts` of the nearest package.json, or null. */
  scripts: Readonly<Record<string, string>> | null;
  platform: string;
  /**
   * How the run was started (04-REQ-63): from a script that names Playwright, and the words the
   * user added (after `--` for npm), or the Playwright arguments (09-REQ-32, 09-D-20). Absent: no
   * arguments are added.
   */
  run?: { script: boolean; tail: readonly string[] };
  /**
   * The test directory relative to the directory the package manager was called from
   * (INIT_CWD), or null when they are the same (09-REQ-32, 09-D-20).
   */
  directory?: string | null;
}

/** Package manager from the user agent, else from the lock file, default npm. */
export function packageManager(
  ctx: Pick<CommandContext, 'userAgent' | 'lockFiles'>,
): PackageManager {
  const agent = ctx.userAgent ?? '';
  if (agent.startsWith('pnpm/')) return 'pnpm';
  if (agent.startsWith('yarn/')) return 'yarn';
  if (agent.startsWith('npm/')) return 'npm';
  if (ctx.lockFiles.pnpm) return 'pnpm';
  if (ctx.lockFiles.yarn) return 'yarn';
  return 'npm';
}

/** The script sets the mode itself or calls the pw-perf runner (09-REQ-32, case 3). */
function setsMode(script: string): boolean {
  return (
    /\bPW_PERF_MODE=/u.test(script) ||
    /\bpw-perf\b/u.test(script) ||
    /\bplaywright-performance-regression\b/u.test(script)
  );
}

/** A script of the project that runs `mode` (for `env`), as in 09-REQ-32 case 3. */
function modeScript(
  scripts: Readonly<Record<string, string>>,
  mode: PerfMode,
  env: string | null,
): string | null {
  if (env !== null && Object.hasOwn(scripts, `perf:${mode}:${env}`)) return `perf:${mode}:${env}`;
  if (Object.hasOwn(scripts, `perf:${mode}`)) return `perf:${mode}`;
  const runs = (text: string): boolean =>
    text.includes(`PW_PERF_MODE=${mode}`) ||
    new RegExp(`\\b(?:pw-perf|playwright-performance-regression) ${mode}\\b`, 'u').test(text);
  const hasEnv = (text: string): boolean =>
    env === null || text.includes(`PW_PERF_ENV=${env}`) || text.includes(`--env ${env}`);
  for (const [name, text] of Object.entries(scripts)) {
    if (runs(text) && hasEnv(text)) return name;
  }
  return null;
}

/**
 * The project's command for `mode` (09-REQ-32), always with the variable (04-REQ-70): the same
 * package script with the variable, a script that sets the mode itself, or plain
 * `playwright test` with the variable.
 */
export function suggestCommand(mode: PerfMode, ctx: CommandContext): string {
  const dir = ctx.directory ?? null;
  return `${dir === null ? '' : `cd ${shellWord(dir)} && `}${modeCommand(mode, ctx)}`;
}

/** The words the run added, for `test` and `check` only (09-REQ-32, 09-D-20). */
function tail(mode: PerfMode, ctx: CommandContext, script: boolean): string {
  const run = ctx.run;
  if (mode === 'thresholds' || run === undefined || run.script !== script) return '';
  return run.tail.map((word) => ` ${shellWord(word)}`).join('');
}

function modeCommand(mode: PerfMode, ctx: CommandContext): string {
  const pm = packageManager(ctx);
  const event = ctx.lifecycleEvent;
  // `npx playwright test` sets npm_lifecycle_event to `npx`: only a script of the project counts
  // (04-REQ-63); without a readable package.json the event is trusted.
  const isScript =
    event !== null && event !== '' && (ctx.scripts === null || Object.hasOwn(ctx.scripts, event));
  if (event !== null && isScript) {
    const script = ctx.lifecycleScript ?? '';
    const added = tail(mode, ctx, true);
    if (!setsMode(script)) {
      return perfCommand(mode, ctx.env, scriptCommand(pm, event) + added, ctx.platform);
    }
    const own = ctx.scripts === null ? null : modeScript(ctx.scripts, mode, ctx.env);
    if (own !== null) return scriptCommand(pm, own);
    return perfCommand(mode, ctx.env, scriptCommand(pm, event) + added, ctx.platform);
  }
  return perfCommand(mode, ctx.env, plainCommand(pm) + tail(mode, ctx, false), ctx.platform);
}

export interface WrittenFile {
  /** File name as shown, e.g. pw-perf-thresholds.json. */
  name: string;
  entries: number;
}

export interface NextHintInput {
  report: Pick<
    RunReport,
    'mode' | 'toolErrors' | 'warnings' | 'endpoints' | 'steps' | 'ci' | 'evaluation'
  > &
    Partial<Pick<RunReport, 'thresholdFiles'>>;
  commands: Record<PerfMode, string>;
  /** Thresholds files written in this run (thresholds mode). */
  written: readonly WrittenFile[];
  /** The thresholds files are temporary: the wizard's check (04-REQ-58, 09-REQ-32 row 5). */
  temporary?: boolean;
}

/** Every blocking check of the run is a nonSuccess or errors check (09-REQ-32, row 7). */
function onlyStatusRulesBlock(report: NextHintInput['report']): boolean {
  let blocking = 0;
  for (const aggregates of [report.endpoints, report.steps]) {
    for (const aggregate of Object.values(aggregates)) {
      for (const check of aggregate.evaluation.checks) {
        if (!check.blocking) continue;
        if (check.rule !== 'nonSuccess' && check.rule !== 'errors') return false;
        blocking += 1;
      }
    }
  }
  return blocking > 0;
}

/**
 * The thresholds command with PW_PERF_PRUNE=1 (10-REQ-10): after the mode variable of a command
 * of perfCommand, else in front of a script that sets the mode itself.
 */
export function pruneCommand(thresholds: string): string {
  const mode = 'PW_PERF_MODE=thresholds';
  const at = thresholds.indexOf(mode);
  return at === -1
    ? `PW_PERF_PRUNE=1 ${thresholds}`
    : `${thresholds.slice(0, at + mode.length)} PW_PERF_PRUNE=1${thresholds.slice(at + mode.length)}`;
}

/** Text after `Next: `, or null when there is no hint (09-REQ-32, rows 1–8). */
export function nextHint(input: NextHintInput): string | null {
  const { report, commands, written } = input;
  if (report.toolErrors.length > 0) return null;
  const measured = Object.keys(report.endpoints).length > 0 || Object.keys(report.steps).length > 0;
  if (!measured) {
    return `nothing was measured: check use.baseURL and the projects of the test command, then run ${commands.check}`;
  }
  if (report.mode === 'thresholds') {
    if (written.length === 0 || input.temporary === true) return null;
    const files = written
      .map((f) => `${f.name} (${String(f.entries)} ${f.entries === 1 ? 'key' : 'keys'})`)
      .join(' and ');
    const local =
      report.ci === null ? '; for CI, derive them on the CI machines (docs/thresholds.md)' : '';
    return `commit ${files}${local}`;
  }
  if (
    report.warnings.some(
      (w) => w.code === 'THRESHOLDS_FILE_MISSING' || w.code === 'THRESHOLDS_FILE_EMPTY',
    )
  ) {
    return `derive thresholds: ${commands.thresholds}`;
  }
  // Row 6a (D-62): thresholds of 1.x, also with a FAILED verdict.
  if (report.warnings.some((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED')) {
    return (report.thresholdFiles ?? []).some((f) => f.legacy !== null)
      ? `derive the thresholds again with the 2.0 method: ${commands.thresholds}`
      : `derive thresholds with the tests that call the approximate keys, or remove them: ${pruneCommand(commands.thresholds)}`;
  }
  if (report.evaluation.status === 'failed') {
    // Only nonSuccess or errors checks block: the responses changed, not the timings.
    const what = onlyStatusRulesBlock(report) ? 'the new response statuses are' : 'the slowdown is';
    return `open the report; if ${what} intended, derive thresholds again: ${commands.thresholds}`;
  }
  return null;
}
