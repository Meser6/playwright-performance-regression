// One perf-mode run as the reporter sees it (01, chapters 3.3 and 4.6): onBegin collects the run
// conditions, onTestEnd aggregates the sample batches, onEnd evaluates, writes the run report,
// the thresholds files in thresholds mode and the outcome file, and prints the summary. Free of
// Node and Playwright imports: files, clock and terminal come from the ReporterHost.
import { DEFAULT_CONFIG, resolveConfig } from '../core/config/index.ts';
import type { ResolvedConfig, ResolvedConfigJson } from '../core/config/index.ts';
import {
  assessRun,
  buildOutcome,
  confirmationLabel,
  dueChecks,
  evaluate,
  withoutEvaluation,
  failedInConfirmationWarning,
  notMeasuredPassCause,
  placeConfirmationStops,
} from '../core/evaluate/index.ts';
import {
  confirmationNoDataText,
  confirmationResultText,
  confirmationStartText,
  countPhrase,
  NO_BROWSER_TESTS_ACTION,
  notMeasuredCause,
  passNotMeasuredWarning,
  testsNotRunIssue,
} from '../core/describe/index.ts';
import type { NotRun } from '../core/describe/index.ts';
import { isMeasured, measuredSamples, notRunWarnings, testsNotRun } from './not-run.ts';
import type {
  ConfirmationPassInput,
  DueCheck,
  LoadedThresholds,
  PassTable,
  RunSource,
  ShardTimeCheck,
  Evaluation,
} from '../core/evaluate/index.ts';
import {
  compileHostPatterns,
  coveredByOrigins,
  createKeyBuilder,
  detectKeyExplosion,
  isHostPattern,
  matchingPattern,
  measuredBaseOrigins,
  normalizationFingerprint,
} from '../core/normalize/index.ts';
import type { KeySample, KeyResult } from '../core/normalize/index.ts';
import {
  buildRunReport,
  buildSummaryMarkdown,
  collapseIssues,
  markCode,
  nextHint,
  packageManager,
  scriptCommand,
  suggestCommand,
  userCommand,
} from '../core/report/index.ts';
import {
  estimateText,
  randomHostIssue,
  scaledMsPerTest,
  startEstimate,
} from '../core/check/index.ts';
import type { CommandContext, PerfMode, WrittenFile } from '../core/report/index.ts';
import { StepRecorder } from './steps.ts';
import { writeJunitFile } from './junit.ts';
import { JOB_SUMMARY_ENV, writeSummaryFile } from './summary.ts';
import type { JunitBuilder } from './junit.ts';
import type { RunReportInput } from '../core/report/index.ts';
import {
  SCHEMA_VERSIONS,
  parseRunReport,
  parseSampleBatch,
  schemaIssueToIssue,
} from '../core/schema/index.ts';
import {
  addKeyedApiRequest,
  addKeyedRequest,
  resultId,
  testIdentity,
  trafficIssues,
} from '../core/stats/index.ts';
import type { TestMeta } from '../core/stats/index.ts';
import type { Aggregates } from '../core/stats/index.ts';
import {
  deriveThresholds,
  diffThresholds,
  formatThresholdsDiffMarkdown,
} from '../core/thresholds/index.ts';
import type { ThresholdsDiff } from '../core/thresholds/index.ts';
import {
  CONFIG_FILE_BASENAME,
  CONFIG_FILE_EXTENSIONS,
  PACKAGE_NAME,
  SAMPLES_ATTACHMENT_NAME,
} from '../core/types/index.ts';
import type {
  Issue,
  Outcome,
  RawRequestSample,
  ReportMode,
  RunReport,
} from '../core/types/index.ts';
import { stringifyStable } from '../core/format/index.ts';
import { colorEnabled, paint } from '../console/color.ts';
import { nextLine, outcomeLine } from '../console/outcome-line.ts';
import { formatCheckSummary } from '../console/check-summary.ts';
import { asciiTerminal } from '../console/box.ts';
import { outcomeWriteFailed, stderrIssue } from '../console/issues.ts';
import { formatStartBanner, workersRow } from '../console/start-banner.ts';
import { formatSummary } from '../console/summary.ts';
import { formatThresholdsDiff } from '../console/thresholds-diff.ts';
import { renderHtmlReport } from '../html/index.ts';
import {
  DEFAULT_MAX_TESTS,
  checkStateDirName,
  generateRunId,
  passCommand,
  passesOverride,
  readModeState,
  runShape,
  scriptEnv,
  testArgsFromArgv,
  testFilters,
  writeModeState,
} from '../mode/index.ts';
import type { PerfModeState } from '../mode/index.ts';
import { notWrappedWarning } from '../registry/index.ts';
import type { RegisteredState, RunConditions } from '../registry/index.ts';
import {
  duplicateBaseUrlLabels,
  measuredTestCount,
  noMeasuredProjectError,
  overriddenLine,
  projectsInRun,
  readRunConditions,
  runConditionsWarning,
  slowMoWarning,
} from './begin.ts';
import {
  JournalAggregator,
  isPassFileName,
  parsePassFile,
  passFileName,
  replayEntries,
  worseStatus,
} from './pass-file.ts';
import { notInstrumentedWarning, workerCrashed } from './not-instrumented.ts';
import { cleanReportDir } from './report-dir.ts';
import type { TestFiles } from './not-instrumented.ts';
import type { PassFile, TestCounts } from './pass-file.ts';
import { shardFileName } from './shard-file.ts';
import type { ShardFile } from './shard-file.ts';
import {
  formatShardSummary,
  mergeOutcomeLine,
  shardOutcomeLine,
} from '../console/shard-summary.ts';
import type { RunConditionsReport } from './begin.ts';
import { hasTraceOrVideo, projectName, sampleAttachments, testMeta, testTitle } from './samples.ts';
import type {
  ConfigLike,
  FullResultLike,
  ReporterHost,
  ResultLike,
  RootSuiteLike,
  TestLike,
} from './types.ts';

/** Keys listed in COLLECTOR_REQUESTS_PENDING (09, chapter 12.1). */
const PENDING_TOP_KEYS = 5;
/** Terminal width without a terminal (09-REQ-22). */
const DEFAULT_WIDTH = 120;
/** A run estimated above this suggests --shard in the start banner (17-REQ-25). */
const LONG_RUN_MS = 2 * 60 * 60 * 1000;
/** The command of the merge job (17-REQ-12). */
const MERGE_COMMAND = 'PW_PERF_MODE=merge npx pw-perf';
/** Folder of the merge: the default report.dir, relative to the working directory (17-REQ-13). */
export const MERGE_DIR = DEFAULT_CONFIG.report.dir;
/**
 * Warnings that only the missing data causes in a merge with a missing shard; the merge leaves
 * them out of the report, its data stays (17-REQ-32, 17-D-15).
 */
export const MISSING_SHARD_WARNINGS: ReadonlySet<string> = new Set([
  'THRESHOLDS_UNSEEN_ENTRIES',
  'THRESHOLDS_WORKLOAD_SHIFT',
  'THRESHOLDS_ENTRIES_NOT_EVALUATED',
]);

/** What a merge gives the session (17-REQ-15, 17-REQ-16): the valid shard files, sorted. */
export interface MergeInput {
  shards: readonly ShardFile[];
  total: number;
  missing: readonly number[];
  /** Absolute paths.configDir in the checkout of the merge job. */
  configDir: string;
  /** Warnings and tool errors of the validation (17-REQ-14). */
  warnings: readonly Issue[];
  toolErrors: readonly Issue[];
}

interface MergeState {
  input: MergeInput;
  finishedAt: Date;
}

/** What the reporter runs with: the registered state of withPerf(), or the defaults. */
export interface RunSettings {
  config: ResolvedConfig;
  snapshot: ResolvedConfigJson;
  mode: PerfModeState;
  packageVersion: string;
  /** Measured project names; null measures every project (no withPerf(), 01-REQ-07). */
  measuredProjects: string[] | null;
  runConditions: RunConditions;
  /** withPerf() was applied: the run conditions are checked (04-REQ-19). */
  registered: boolean;
  /** Warnings found before the run: withPerf(), or NOT_WRAPPED_WITH_PERF. */
  warnings: Issue[];
  /** Problems that make the run result untrustworthy, e.g. an invalid PW_PERF_* value. */
  toolErrors: Issue[];
  /** withPerf() got the package config; false checks for CONFIG_FILE_NOT_PASSED (03-REQ-29). */
  perfConfigPassed?: boolean;
  /** Workers from the baseline found by withPerf() (01-REQ-44); absent without it. */
  workers?: RegisteredState['workers'];
  /** Thresholds files read by withPerf() before the tests (01-REQ-45); absent: read them here. */
  thresholds?: RegisteredState['thresholds'];
}

/**
 * Settings of the run (01-REQ-07): the registered state, or in perf mode without withPerf() the
 * default config with every project measured and one NOT_WRAPPED_WITH_PERF warning. Null when
 * perf mode is off: the reporter then does nothing (P-02).
 */
export function runSettings(
  registered: RegisteredState | undefined,
  env: Readonly<Record<string, string | undefined>>,
  packageVersion: string,
): RunSettings | null {
  if (registered !== undefined) {
    return {
      config: registered.config,
      snapshot: registered.snapshot,
      mode: registered.mode,
      packageVersion: registered.packageVersion,
      measuredProjects: registered.measuredProjects,
      runConditions: registered.runConditions,
      registered: true,
      warnings: [...registered.warnings],
      toolErrors: [],
      perfConfigPassed: registered.perfConfigPassed ?? true,
      ...(registered.workers === undefined ? {} : { workers: registered.workers }),
      ...(registered.thresholds === undefined ? {} : { thresholds: registered.thresholds }),
    };
  }
  const read = readModeState(env);
  if (read.ok && read.value === null) return null;
  const mode: PerfModeState = read.ok && read.value !== null ? read.value : { mode: 'test' };
  const resolved = resolveConfig(undefined, {
    mode: mode.mode === 'thresholds' ? 'thresholds' : 'test',
    ...passesOverride(mode),
    ...(mode.confirm === undefined ? {} : { confirm: mode.confirm }),
    ...(mode.env === undefined ? {} : { env: mode.env }),
    ...(mode.thresholdsDir === undefined ? {} : { thresholdsDir: mode.thresholdsDir }),
  });
  if (!resolved.ok) throw new Error('the default package config is not valid');
  return {
    config: resolved.value.config,
    snapshot: resolved.value.snapshot,
    mode,
    packageVersion,
    measuredProjects: null,
    runConditions: {
      overridden: [],
      removedReporters: [],
      replacedReporters: [],
    },
    registered: false,
    warnings: [notWrappedWarning()],
    toolErrors: read.ok ? [] : read.issues,
  };
}

function internalError(where: string, error: unknown): Issue {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  return {
    code: 'REPORTER_INTERNAL_ERROR',
    message: `Unexpected error in the reporter (${where}): ${text}`,
    hint: 'This is a bug in the package; please report it with the message above.',
  };
}

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/**
 * COLLECTOR_REQUESTS_PENDING: requests still pending at the end of a test, per key; null without
 * any. Exported for the golden data check (12-AC-08).
 */
export function requestsPendingWarning(pending: ReadonlyMap<string, number>): Issue | null {
  if (pending.size === 0) return null;
  let total = 0;
  for (const n of pending.values()) total += n;
  const top = [...pending]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, PENDING_TOP_KEYS)
    .map(([key, n]) => `${key} (${n})`);
  return {
    code: 'COLLECTOR_REQUESTS_PENDING',
    message: `${plural(total, 'request was', 'requests were')} still pending at the end of a test; most in: ${top.join(', ')}.`,
    hint: 'Exclude long polling and streaming with measure.exclude, or raise measure.pendingTimeoutMs.',
  };
}

export interface SessionOptions {
  /** Renders report.html from the run report (11); renderHtmlReport by default. */
  renderHtml?: ((report: RunReport) => string) | undefined;
  /** Builds summary.md (19); buildSummaryMarkdown by default. */
  buildSummary?: typeof buildSummaryMarkdown;
  /** Builds junit.xml from the run report (16); buildJunitXml by default. */
  buildJunit?: JunitBuilder | undefined;
}

export class RunSession {
  private readonly host: ReporterHost;
  private readonly settings: RunSettings;
  private readonly options: SessionOptions;
  private readonly warnings: Issue[];
  private readonly toolErrors: Issue[];
  private startedAt: Date;
  private runId: string;
  private configDir: string;
  /** Package name or config path for the report (02-REQ-42). */
  private suite: { name: string; source: 'package' | 'config' } | null = null;
  private maxFailures = 0;
  private measured: ReadonlySet<string> = new Set();
  /** Projects that are only dependencies or teardowns of other projects (08-REQ-31). */
  private dependencyOnly: ReadonlySet<string> = new Set();
  private conditions: RunConditionsReport;
  private normalization: string;
  private aggregator: JournalAggregator;
  private keyOf: (sample: KeySample) => KeyResult;
  private readonly steps: StepRecorder;
  /** onBegin failed: the evaluation is not possible. */
  private fatal = false;
  private testsStarted = 0;
  private readonly testsSeen = new Set<TestLike>();
  /** Tests without a batch: not wrapped, and lost to a crashed worker (09-REQ-34). */
  private readonly notInstrumented: TestFiles = {};
  private readonly crashedTests: TestFiles = {};
  private withArtifacts = 0;
  /** Test counts of the passes 2…N merged into this one (04-REQ-64). */
  private readonly mergedTests: TestCounts = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  /** Passes merged into the report and passes without data (02-REQ-37). */
  private completedPasses = 1;
  /** pass-1.json as first written after the main pass; later writes only change due (02-REQ-36). */
  private firstPassFile: PassFile | null = null;
  private readonly failedPasses: number[] = [];
  /** Passes used as confirmation (09-REQ-50): extra passes of a test run, passes 2–3 otherwise. */
  private readonly confirmationPasses: ConfirmationPassInput[] = [];
  /** Thresholds files read once per run (09-REQ-01): for the confirmation and the evaluation. */
  private loadedThresholds: LoadedThresholds | null = null;
  /** Warnings and tool errors before onBegin ended: the same in every pass. */
  private beginWarnings = 0;
  private beginToolErrors = 0;
  private readonly pending = new Map<string, number>();
  /** Check (04, chapter 4.11): counters for the output and the estimate. */
  private readonly checkRun = {
    selected: 0,
    ran: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    durations: [] as number[],
    setupMs: 0,
    requests: new Map<string, number>(),
    tests: new Map<string, number>(),
  };
  private configLike: ConfigLike | null = null;
  /** FullConfig.rootDir, protected from emptying report.dir (04-REQ-71). */
  private rootDir = '';
  /** Measured projects with a non-skipped test that has a batch, and those with requests. */
  private readonly instrumentedProjects = new Set<string>();
  private readonly projectsWithRequests = new Set<string>();
  /** Measured projects with browser samples; the others with requests are request only (02-REQ-42). */
  private readonly projectsWithBrowserRequests = new Set<string>();
  /** Measured tests that opened a browser and the APIRequestContext calls (09-REQ-67). */
  private readonly browserTests = new Set<string>();
  private requestCalls = 0;
  private playwrightVersion = '';
  /** FullConfig.shard of a perf-mode run (17-REQ-01); null without --shard. */
  private shard: { current: number; total: number } | null = null;
  /** FullConfig.configFile, for the shard file (17-REQ-10). */
  private configFile: string | undefined;
  /** Measured tests of one pass, for the shard summary (17-REQ-08). */
  private passTests = 0;
  /** Machine and CI of the report: this process, or the shards in a merge (17-REQ-16). */
  private hostInfo: RunReport['host'];
  private ciInfo: RunReport['ci'];
  /** The shard merge this session finishes (17-REQ-15); null in a Playwright run. */
  private merging: MergeState | null = null;
  /** The test tree of onBegin, for the tests that did not run (09-REQ-71). */
  private rootSuite: RootSuiteLike | null = null;
  /** testsNotRun of the main pass of a test run (09-REQ-71). */
  private mainNotRun: NotRun | null = null;
  /** The pass in the role of pass 1 of a thresholds run (04-REQ-81). */
  private mainPass = 1;

  constructor(host: ReporterHost, settings: RunSettings, options: SessionOptions = {}) {
    this.host = host;
    this.settings = settings;
    this.options = options;
    this.warnings = [...settings.warnings];
    this.toolErrors = [...settings.toolErrors];
    this.startedAt = host.now();
    this.runId = settings.mode.runId ?? generateRunId(this.startedAt, host.random);
    this.configDir = host.cwd;
    this.conditions = { workers: 1, projects: [], overriddenSettings: [] };
    const keys = settings.config.keys;
    this.normalization = normalizationFingerprint(keys, { baseOrigins: [] });
    this.aggregator = this.createAggregator();
    this.keyOf = createKeyBuilder(keys, { baseOrigins: [] });
    this.steps = new StepRecorder(settings.config);
    this.hostInfo = host.host;
    this.ciInfo = host.ci;
  }

  /** A run of one shard writes a shard file instead of evaluating (17-REQ-05). */
  private get sharded(): boolean {
    return this.shard !== null && !this.check && this.merging === null;
  }

  /** Mode of the run report; a check aggregates like a measurement run (04-REQ-48). */
  private get mode(): ReportMode {
    const mode = this.settings.mode.mode;
    return mode === 'check' ? 'test' : mode;
  }

  /** One pass and a report without thresholds and without an evaluation (20, D-88). */
  private get measureOnly(): boolean {
    return this.settings.mode.mode === 'measure';
  }

  /** A dry run: nothing is evaluated or written (04, chapter 4.11). */
  private get check(): boolean {
    return this.settings.mode.mode === 'check';
  }

  /**
   * Passes of the run (D-39): one in a check, N of PW_PERF_PASS=k/N in passes 2…N; a thresholds
   * run has run.passes.thresholds, a test run one planned pass (D-61) and, in a confirmation pass,
   * the main pass plus the confirmation passes.
   */
  private get passes(): number {
    if (this.check) return 1;
    const planned = this.mode === 'thresholds' ? this.settings.config.run.passes.thresholds : 1;
    return this.settings.mode.pass?.total ?? planned;
  }

  /** thresholds.method.confirmationPasses of the preset (10-REQ-23). */
  private get maxConfirmationPasses(): number {
    return this.settings.config.thresholds.method.confirmationPasses;
  }

  /**
   * A test run with run.confirm: exceedances of the main pass start confirmation passes
   * (04-REQ-76, 09-REQ-49).
   */
  private get confirmsInExtraPasses(): boolean {
    return !this.check && this.mode === 'test' && this.settings.config.run.confirm;
  }

  /** This process is a confirmation pass of a test run (04-REQ-76): every pass after the main one. */
  private get isConfirmationPass(): boolean {
    return !this.check && this.mode === 'test' && this.settings.mode.pass !== undefined;
  }

  /** Number of this pass, from 1 (04-REQ-64). */
  private get passIndex(): number {
    return this.check ? 1 : (this.settings.mode.pass?.index ?? 1);
  }

  private createAggregator(): JournalAggregator {
    const cfg = this.settings.config;
    return new JournalAggregator({
      advanced: cfg.advanced,
      successStatuses: cfg.measure.successStatuses,
      errors: cfg.checks.errors,
      measuredProjects: this.measured,
      dependencyProjects: this.dependencyOnly,
      evaluatedPercentile: cfg.checks.time.percentile.level,
      rawUrls: cfg.report.rawUrls,
      coldSamples: cfg.measure.coldSamples,
      minSamples: cfg.thresholds.method.minSamples,
    });
  }

  private info(line: string): void {
    this.host.stdout.write(`${PACKAGE_NAME}: ${line}\n`);
  }

  /** A hook threw: the error goes to the report and the outcome file (01-REQ-16). */
  recordInternalError(where: string, error: unknown): void {
    this.toolErrors.push(internalError(where, error));
    if (where === 'onBegin') this.fatal = true;
  }

  begin(fullConfig: ConfigLike, suite: RootSuiteLike): void {
    this.playwrightVersion = fullConfig.version;
    // Only the projects of this run count: the test command selects them (04-REQ-18, D-44).
    const inRun = projectsInRun(fullConfig, suite);
    const config: ConfigLike = {
      ...fullConfig,
      projects: fullConfig.projects.filter((p) => inRun.has(p.name)),
    };
    this.configLike = config;
    this.configFile = config.configFile;
    // --shard: no evaluation in this process, the merge evaluates all shards (17-REQ-01).
    this.shard = config.shard === null ? null : { ...config.shard };
    this.startedAt = this.host.now();
    if (this.settings.mode.runId === undefined) {
      this.runId = generateRunId(this.startedAt, this.host.random);
    }
    const io = this.host.io;
    this.configDir =
      config.configFile === undefined ? config.rootDir : io.directoryOf(config.configFile);
    this.rootDir = config.rootDir;
    this.suite = io.readSuite(this.configDir, config.configFile);
    // The outcome of an earlier run must never be read by a CI job (04-REQ-62); pass files of an
    // earlier run must never be merged (02-REQ-36). Passes 2…N leave both alone.
    if (this.passIndex === 1) {
      try {
        io.removeFileSync(this.outcomePath());
      } catch {
        // A file that cannot be removed is overwritten in onEnd.
      }
    }
    if (this.passIndex === 1 && !this.check) this.removePassFiles();
    this.maxFailures = config.maxFailures;
    const names = this.settings.measuredProjects ?? config.projects.map((p) => p.name);
    this.measured = new Set(names.filter((name) => inRun.has(name)));
    this.dependencyOnly = new Set(
      config.projects.flatMap((p) => [
        ...p.dependencies,
        ...(p.teardown === undefined ? [] : [p.teardown]),
      ]),
    );
    this.checkRun.selected = suite
      .allTests()
      .filter((t) => this.measured.has(projectName(t))).length;
    this.conditions = readRunConditions(
      config,
      this.measured,
      this.settings.runConditions.overridden,
    );

    // Keys and the fingerprint depend on the baseURL origins of measured projects (07-REQ-20).
    const baseOrigins = measuredBaseOrigins(
      this.conditions.projects.map((p, i) => ({
        role: p.role,
        baseURL: config.projects[i]?.use.baseURL,
      })),
    );
    const keys = this.settings.config.keys;
    this.normalization = normalizationFingerprint(keys, { baseOrigins });
    this.keyOf = createKeyBuilder(keys, { baseOrigins });
    this.aggregator = this.createAggregator();

    if (this.settings.registered) {
      const changed = runConditionsWarning(this.conditions);
      if (changed !== null) this.warnings.push(changed);
      const slowMo = slowMoWarning(config, this.measured);
      if (slowMo !== null) this.warnings.push(slowMo);
    }
    const duplicate = duplicateBaseUrlLabels(this.conditions, config, keys);
    if (duplicate !== null) this.warnings.push(duplicate);
    const empty = emptyBaseUrlWarning(this.conditions, config, this.baseUrlHint('test'));
    if (empty !== null) this.warnings.push(empty);
    if (this.settings.registered && this.settings.perfConfigPassed === false) {
      const notPassed = configFileNotPassedWarning(io.listDirSync(this.configDir));
      if (notPassed !== null) this.warnings.push(notPassed);
    }
    // A run without any project (an empty shard, 17-REQ-06) is not "only setup projects".
    if (this.settings.registered && this.measured.size === 0 && inRun.size > 0) {
      this.toolErrors.push(noMeasuredProjectError(inRun));
    }
    this.beginWarnings = this.warnings.length;
    this.beginToolErrors = this.toolErrors.length;
    this.passTests = measuredTestCount(suite.allTests(), this.measured);
    this.rootSuite = suite;
    // A shard keeps the inputs of all its passes for the shard file (17-REQ-10).
    if (this.passes > 1 || this.sharded || this.confirmsInExtraPasses) {
      this.aggregator.journal = [];
    }
    if (this.isConfirmationPass) {
      this.info(
        `${confirmationLabel(this.passIndex, this.passes - 1)} started: repeating the tests for ${this.dueText()} (perf mode "${this.mode}")`,
      );
      return;
    }
    if (this.passIndex > 1) {
      this.info(`pass ${String(this.passIndex)}/${String(this.passes)} (perf mode "${this.mode}")`);
      return;
    }
    const overridden = overriddenLine(this.settings.runConditions);
    if (overridden !== null) this.info(overridden);
    this.host.stdout.write(this.startBanner(suite));
  }

  /** testsNotRun of the main pass from pass-1.json, for a confirmation pass (04-REQ-81). */
  private passOneNotRun(): NotRun | null {
    try {
      const text = this.host.io.readTextFileSync(this.passPath(1));
      return text === null ? null : ((JSON.parse(text) as { notRun?: NotRun }).notRun ?? null);
    } catch {
      return null;
    }
  }

  /**
   * "3 endpoints": the checks due in this confirmation pass, from the file of pass 1 (04-REQ-76);
   * "the slower endpoints" when it cannot be read.
   */
  private dueText(): string {
    const text = this.host.io.readTextFileSync(this.passPath(1));
    if (text !== null) {
      try {
        const due = (JSON.parse(text) as { due?: { api?: number; step?: number } }).due;
        if (due !== undefined && ((due.api ?? 0) > 0 || (due.step ?? 0) > 0)) {
          return countPhrase(due);
        }
      } catch {
        // The fallback below.
      }
    }
    return 'the slower endpoints';
  }

  /** report.dir as an absolute path. */
  private reportDir(): string {
    const io = this.host.io;
    // The merge reads and writes the default report folder of the working directory (17-REQ-13).
    if (this.merging !== null) return io.resolvePath(this.host.cwd, MERGE_DIR);
    return io.resolvePath(this.configDir, this.settings.config.report.dir);
  }

  /** Removes pass-<k>.json files of an earlier run (02-REQ-36). */
  private removePassFiles(): void {
    const io = this.host.io;
    const dir = this.reportDir();
    for (const name of io.listDirSync(dir)) {
      if (!isPassFileName(name)) continue;
      try {
        io.removeFileSync(io.resolvePath(dir, name));
      } catch {
        // A left-over file has another run id and is never merged.
      }
    }
  }

  /** Time per test execution of the last run report in report.dir (04-REQ-66), or null. */
  private lastMsPerTest(): { ms: number; workers: number | null } | null {
    const path = this.host.io.resolvePath(this.reportDir(), 'report.json');
    const text = this.host.io.readTextFileSync(path);
    if (text === null) return null;
    const parsed = parseRunReport(text, path);
    if (!parsed.ok) return null;
    const ms = scaledMsPerTest(parsed.value, this.conditions.workers);
    return ms === null ? null : { ms, workers: parsed.value.runConditions.workers };
  }

  /** The start banner (04-REQ-65). */
  private startBanner(suite: RootSuiteLike): string {
    const cfg = this.settings.config;
    const io = this.host.io;
    const tests = measuredTestCount(suite.allTests(), this.measured);
    const file =
      this.shard !== null
        ? shardFileName(this.shard)
        : cfg.report.html
          ? 'report.html'
          : 'report.json';
    const { width, color } = this.terminal();
    const last = this.check ? null : this.lastMsPerTest();
    const lastMs = last?.ms ?? null;
    return formatStartBanner(
      {
        packageName: 'pw-perf',
        mode: this.settings.mode.mode,
        measured: this.conditions.projects.filter((p) => p.role === 'measured').map((p) => p.name),
        dependencies: this.conditions.projects
          .filter((p) => p.role !== 'measured')
          .map((p) => p.name),
        tests,
        passes: this.passes,
        ...(this.confirmsInExtraPasses
          ? { confirmation: 1 + this.maxConfirmationPasses }
          : this.mode === 'test' && !this.check && this.passes === 1
            ? { confirmation: 'off' as const }
            : {}),
        maxTests: this.settings.mode.maxTests ?? DEFAULT_MAX_TESTS,
        workers: workersRow({
          mode: this.settings.mode.mode,
          workers: this.conditions.workers,
          ...(this.settings.workers === undefined ? {} : { info: this.settings.workers }),
        }),
        estimate: this.check
          ? null
          : startEstimate({
              tests,
              passes: this.passes,
              msPerTest: lastMs,
              ...(this.confirmsInExtraPasses
                ? { confirmationPasses: this.maxConfirmationPasses }
                : {}),
              // 04-REQ-66, D-75: the time of a run on other workers is scaled to this one.
              ...(last?.workers === null || last?.workers === undefined
                ? {}
                : { adjusted: { from: last.workers, to: this.conditions.workers } }),
            }),
        // 17-REQ-25: a run without shards estimated above 2 hours could be split; with
        // confirmation the time with every confirmation pass counts (D-61).
        long:
          !this.check &&
          this.shard === null &&
          lastMs !== null &&
          tests *
            (this.confirmsInExtraPasses ? 1 + this.maxConfirmationPasses : this.passes) *
            lastMs >
            LONG_RUN_MS,
        shard: this.shard,
        report: this.check
          ? null
          : io.relativeSlashPath(this.host.cwd, io.resolvePath(this.reportDir(), file)),
        // run.grep already selects the measured subset (04-REQ-65, 04-D-51).
        tip: cfg.run.grep === null && testFilters(testArgsFromArgv(this.host.argv)).length === 0,
      },
      { width, color, ascii: asciiTerminal(this.host.env) },
    );
  }

  testBegin(): void {
    // At the first test, not in onBegin: --list and an empty filter change no file (04-REQ-71).
    if (this.testsStarted === 0 && this.passIndex === 1 && !this.check && !this.fatal) {
      this.emptyReportDir();
    }
    this.testsStarted += 1;
  }

  /** Empties report.dir behind the guard (04-REQ-71). */
  private emptyReportDir(): void {
    const io = this.host.io;
    const cfg = this.settings.config;
    const reportDir = this.reportDir();
    try {
      const warning = cleanReportDir(io, {
        reportDir,
        shownPath: io.relativeSlashPath(this.host.cwd, reportDir),
        protectedDirs: [
          { path: this.host.cwd, name: 'project directory' },
          { path: this.configDir, name: 'Playwright config directory' },
          { path: this.rootDir, name: 'Playwright rootDir' },
          { path: io.resolvePath(this.configDir, cfg.thresholds.dir), name: 'thresholds.dir' },
          { path: io.homeDir(), name: 'home directory' },
        ],
        thresholdsPrefix: cfg.thresholds.filePrefix,
      });
      if (warning !== null) this.warnings.push(warning);
    } catch (error) {
      this.recordInternalError('onTestBegin', error);
    }
  }

  testEnd(test: TestLike, result: ResultLike): void {
    this.testsSeen.add(test);
    if (hasTraceOrVideo(result)) this.withArtifacts += 1;

    const bodies = sampleAttachments(result);
    const measured = this.measured.has(projectName(test));
    if (this.check) this.countCheck(test, result, measured);
    const relative = (file: string): string => this.host.io.relativeSlashPath(this.configDir, file);
    const meta = this.passMeta(testMeta(test, result, relative(test.location.file)), test);
    // Steps come from the result, not from the batch, so they are read without it (06-REQ-16).
    this.steps.record(this.aggregator, test, result.steps, meta, relative);
    // With measure.api off there are no request samples and no batch is expected (09-REQ-35).
    if (!this.settings.config.measure.api) return;
    if (bodies.length === 0) {
      // Every test of a measured project has a batch, also an empty one (01-REQ-18).
      if (measured && result.status !== 'skipped') {
        const lost = workerCrashed(result) ? this.crashedTests : this.notInstrumented;
        lost[test.id] = meta.file;
      }
      return;
    }
    const project = projectName(test);
    if (measured && result.status !== 'skipped') {
      this.instrumentedProjects.add(project);
    }
    if (bodies.length > 1) {
      this.warnings.push({
        code: 'ATTACHMENT_DUPLICATE',
        message: `Test "${meta.title}" has ${bodies.length} ${SAMPLES_ATTACHMENT_NAME} attachments; all of them were processed.`,
        hint: 'Apply withPerfFixtures() once per test object.',
      });
    }
    for (const body of bodies) {
      const parsed = parseSampleBatch(body, meta.title);
      if (!parsed.ok) {
        // The attachment is skipped (01, chapter 8; 02-AC-13).
        this.toolErrors.push(...parsed.issues.map(schemaIssueToIssue));
        continue;
      }
      const batch = parsed.value;
      this.warnings.push(...batch.diagnostics);
      // Browser requests and APIRequestContext calls both count as requests (09-REQ-33, 15-REQ-13).
      const requestCount = batch.requests.length + batch.apiRequests.length;
      if (measured && requestCount > 0) this.projectsWithRequests.add(project);
      if (measured && batch.requests.length > 0) this.projectsWithBrowserRequests.add(project);
      if (measured && batch.collector.browserName !== null) this.browserTests.add(test.id);
      if (measured) this.requestCalls += batch.apiRequests.length;
      if (measured) {
        const n = this.checkRun.requests.get(project) ?? 0;
        this.checkRun.requests.set(project, n + requestCount);
      }
      const keyed = (result: KeyResult, status: RawRequestSample['status']): void => {
        this.warnings.push(...result.issues);
        if (result.ok && status === 'PENDING' && measured) {
          this.pending.set(result.key, (this.pending.get(result.key) ?? 0) + 1);
        }
      };
      batch.requests.forEach((sample, ordinal) => {
        const result = addKeyedRequest(
          this.aggregator,
          this.keyOf,
          { ...sample, test: meta, ordinal },
          batch.collector.browserName,
        );
        keyed(result, sample.status);
      });
      // API calls follow the browser samples, so every sample of the result has its own ordinal.
      const offset = batch.requests.length;
      batch.apiRequests.forEach((sample, index) => {
        const result = addKeyedApiRequest(this.aggregator, this.keyOf, {
          ...sample,
          test: meta,
          ordinal: offset + index,
        });
        keyed(result, sample.status);
      });
    }
    // Closes the run for the per-test data and the waterfall, also after an empty batch; the
    // aggregator ignores results of projects that are not measured (08-REQ-36).
    this.aggregator.endResult(meta);
  }

  /**
   * In pass k the repetition index moves by (k − 1) × repeatEach of the test's project, so the
   * results of one test in different passes have different resultIds (08-REQ-08, D-39).
   */
  private passMeta(meta: TestMeta, test: TestLike): TestMeta {
    if (this.passIndex === 1) return meta;
    const project = this.conditions.projects.find((p) => p.name === meta.project);
    const index = (this.passIndex - 1) * (project?.repeatEach ?? 1) + test.repeatEachIndex;
    return { ...meta, repeatEachIndex: index, resultId: resultId(test.id, index, meta.retry) };
  }

  /** Warnings known only at the end of the run (09, chapter 12.1). */
  private runWarnings(): Issue[] {
    const issues: Issue[] = [];
    // Projects with instrumented tests but no request sample, e.g. API tests (09-REQ-33).
    const silent = [...this.instrumentedProjects]
      .filter((p) => !this.projectsWithRequests.has(p))
      .sort();
    if (silent.length > 0) {
      issues.push({
        code: 'RUN_PROJECT_NO_REQUESTS',
        message: `Measured ${silent.length === 1 ? 'project' : 'projects'} ${silent.join(', ')} recorded no request sample.`,
        hint: 'Check use.baseURL, withPerfFixtures and measure.include/exclude; API tests are measured when they import test from the wrapped test object, and clients from request.newContext() after trackRequestContext().',
      });
    }
    // Right after RUN_PROJECT_NO_REQUESTS (09-REQ-67).
    issues.push(...this.browserDeclarationWarnings());
    const notInstrumented = notInstrumentedWarning(this.notInstrumented, this.crashedTests);
    if (notInstrumented !== null) issues.push(notInstrumented);
    if (this.withArtifacts > 0) {
      issues.push({
        code: 'RUN_CONDITIONS_CHANGED',
        message: `${plural(this.withArtifacts, 'test result has', 'test results have')} a trace or video attachment, although perf mode turns them off; recording slows the browser down.`,
        hint: 'Remove test.use({ trace, video }) from test files for perf-mode runs.',
      });
    }
    return issues;
  }

  /**
   * The check of run.apiOnly after the run (09-REQ-67, D-75): RUN_BROWSER_TESTS_PARALLEL when a
   * test opened a browser in a run on more than 1 worker, RUN_NO_BROWSER_TESTS when a thresholds
   * run or a check on the 1 worker forced for browser tests had no browser test but request calls
   * (requires action when run.apiOnly: true would run on more than 1 worker, D-87).
   * A shard run leaves it to the merge, which counts the batches of every shard.
   */
  private browserDeclarationWarnings(): Issue[] {
    if (this.sharded) return [];
    const workers = this.settings.workers ?? this.merging?.input.shards[0]?.workers;
    const apiOnly = this.settings.config.run.apiOnly;
    const browser = this.browserTests.size;
    const w = this.conditions.workers;
    if (browser > 0 && w > 1) {
      const fromBaseline =
        this.settings.mode.mode !== 'thresholds' &&
        !this.measureOnly &&
        workers !== undefined &&
        workers.baseline !== null &&
        workers.workers > 1;
      return [
        {
          code: 'RUN_BROWSER_TESTS_PARALLEL',
          message: `${plural(browser, 'test')} opened a browser, but the run used ${String(w)} workers: parallel browsers load the test environment and this machine, so timings are noisier and smaller slowdowns go undetected.`,
          hint: apiOnly
            ? `Remove run.apiOnly from the perf config (these tests open a browser)${this.measureOnly ? '' : ' and derive the thresholds again'}: browser tests are measured on 1 worker.`
            : fromBaseline
              ? 'Derive the thresholds again: the thresholds run measures browser tests on 1 worker.'
              : 'Check what changes workers after withPerf() in the Playwright config or in the test command.',
        },
      ];
    }
    const forcedForBrowser =
      this.settings.mode.mode === 'thresholds' ||
      this.measureOnly ||
      (this.check && workers !== undefined && workers.baseline === null);
    if (
      !apiOnly &&
      forcedForBrowser &&
      w === 1 &&
      (workers === undefined || workers.forced === 1) &&
      browser === 0 &&
      this.requestCalls > 0
    ) {
      // The workers of this run with run.apiOnly: true; more than 1 requires action (D-87).
      const again = this.measureOnly ? '' : ' Then derive the thresholds again.';
      const up = workers === undefined ? null : Math.min(workers.configured, workers.cores);
      return [
        up !== null && up > 1
          ? {
              code: 'RUN_NO_BROWSER_TESTS',
              message: `${NO_BROWSER_TESTS_ACTION}: perf runs measure browser tests on 1 worker unless run.apiOnly is true.`,
              hint: `If these tests never open a browser, set run.apiOnly: true in the perf config: they then run on up to ${String(up)} workers (workers in the Playwright config, at most the CPU cores of this machine), so perf runs take less time.${again}`,
            }
          : {
              code: 'RUN_NO_BROWSER_TESTS',
              message:
                'No measured test opened a browser, yet perf runs use 1 worker for browser tests.',
              hint: `If these tests never open a browser, set run.apiOnly: true in the perf config: API-only tests are measured on the workers in the Playwright config, at most the CPU cores of this machine; with more than 1 worker there, perf runs take less time.${again}`,
            },
      ];
    }
    return [];
  }

  private pendingWarning(): Issue | null {
    return requestsPendingWarning(this.pending);
  }

  /** Test counts of this pass only. */
  private ownTests(): TestCounts {
    const tests = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
    for (const test of this.testsSeen) tests[test.outcome()] += 1;
    return tests;
  }

  /**
   * testsNotRun of this pass (09-REQ-71): null unless it ended passed or failed without stopping at
   * maxFailures.
   */
  private notRunOf(status: FullResultLike['status']): NotRun | null {
    const suite = this.rootSuite;
    if (suite === null || (status !== 'passed' && status !== 'failed')) return null;
    if (this.maxFailures > 0 && this.ownTests().unexpected >= this.maxFailures) return null;
    return testsNotRun(
      suite.allTests().map((t) => ({
        project: projectName(t),
        results: t.results?.length ?? 1,
        outcome: t.outcome(),
      })),
      this.configLike?.projects ?? [],
      this.measured,
    );
  }

  /**
   * TESTS_NOT_RUN of the main pass (09-REQ-71): an error when nothing was measured, else a warning
   * whose tests stay out of the confirmation passes (D-82, 08-REQ-48).
   */
  private addNotRun(status: FullResultLike['status']): void {
    const n = this.notRunOf(status);
    this.mainNotRun = n;
    if (n === null || n.notRun === 0) return;
    const empty = this.aggregator.empty;
    const { error, issue } = testsNotRunIssue(
      n,
      empty,
      this.sharded ? this.shard : null,
      this.measureOnly,
    );
    (error ? this.toolErrors : this.warnings).push(issue);
    if (error) return;
    for (const t of this.rootSuite?.allTests() ?? []) {
      if ((t.results?.length ?? 1) > 0 || !this.measured.has(projectName(t))) continue;
      const file = this.host.io.relativeSlashPath(this.configDir, t.location.file);
      this.aggregator.notRunInMain.add(testIdentity(projectName(t), file, testTitle(t)));
    }
  }

  /** Test counts of the run: the sum over the merged passes (02-REQ-37). */
  private testsResult(status: FullResultLike['status']): RunReport['tests'] {
    const own = this.ownTests();
    const merged = this.mergedTests;
    return {
      status,
      expected: own.expected + merged.expected,
      unexpected: own.unexpected + merged.unexpected,
      flaky: own.flaky + merged.flaky,
      skipped: own.skipped + merged.skipped,
    };
  }

  /** A measured project with request calls and no browser sample (02-REQ-42). */
  private requestOnly(p: { name: string; role: string }): boolean {
    return (
      p.role === 'measured' &&
      this.projectsWithRequests.has(p.name) &&
      !this.projectsWithBrowserRequests.has(p.name)
    );
  }

  private source(): RunSource {
    const browsers = this.conditions.projects
      .filter((p) => p.role === 'measured' && p.browserName !== null)
      .map((p) => p.browserName as string);
    const { nodeVersion: _, ...host } = this.hostInfo;
    return {
      browsers: [...new Set(browsers)].sort(),
      playwrightVersion: this.playwrightVersion,
      host,
      normalization: this.normalization,
      stepNormalization: this.steps.fingerprint(),
      coldSamples: this.settings.config.measure.coldSamples,
      // 17-REQ-30: the shards of a merged run, compared with generated.shards.
      shards: this.merging?.input.total ?? 1,
    };
  }

  private reportInput(
    status: FullResultLike['status'],
    finishedAt: Date,
    aggregates: Aggregates,
    evaluation: ReturnType<typeof evaluate>,
    warnings: Issue[],
    toolErrors: Issue[],
  ): RunReportInput {
    return {
      meta: {
        tool: { name: PACKAGE_NAME, version: this.settings.packageVersion },
        runId: this.runId,
        mode: this.mode,
        startedAt: this.startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        env: this.settings.config.run.env,
        configDir: this.configDir,
        ...(this.suite === null ? {} : { suite: this.suite }),
        ci: this.ciInfo,
        host: this.hostInfo,
        playwright: { version: this.playwrightVersion },
      },
      config: this.settings.snapshot,
      normalization: this.normalization,
      stepNormalization: this.steps.fingerprint(),
      passes: {
        planned: this.passes,
        completed: this.completedPasses,
        failed: [...this.failedPasses],
      },
      runConditions: {
        ...this.conditions,
        projects: this.conditions.projects.map((p) =>
          this.requestOnly(p) ? { ...p, requestOnly: true as const } : p,
        ),
      },
      tests: this.testsResult(status),
      shards: this.shardsField(),
      aggregates,
      evaluation,
      warnings,
      toolErrors,
    };
  }

  /** The shards field of the report (17-REQ-17): null without a merge. */
  private shardsField(): RunReport['shards'] {
    if (this.merging === null) return null;
    const { input } = this.merging;
    return {
      total: input.total,
      missing: [...input.missing],
      list: input.shards.map((shard) => ({
        index: shard.shard.current,
        runId: shard.runId,
        startedAt: shard.startedAt,
        finishedAt: shard.finishedAt,
        status: shard.status,
        passes: { ...shard.passes, failed: [...shard.passes.failed] },
        tests: { status: shard.status, ...shard.tests },
        samples: shard.entries.filter((e) => e[0] === 'r' || e[0] === 's').length,
        host: { ...shard.host },
        buildUrl: shard.ci?.buildUrl ?? null,
      })),
    };
  }

  private terminal(): { width: number; color: boolean } {
    const out = this.host.stdout;
    return {
      width:
        out.isTTY === true && out.columns !== undefined && out.columns > 0
          ? out.columns
          : DEFAULT_WIDTH,
      color: colorEnabled(out, this.host.env),
    };
  }

  /**
   * onEnd (01, chapter 3.3, steps 8–9). Returns the status for Playwright: `failed` when the
   * outcome exit code is not 0, otherwise nothing, so Playwright keeps its own (01-REQ-17).
   */
  async end(result: FullResultLike): Promise<{ status?: FullResultLike['status'] } | undefined> {
    // Passes 2…N only write their data for the first pass (04-REQ-64).
    if (this.passIndex > 1) return this.endLaterPass(result);
    // --list, or a filter that selected no test: no report, no outcome, no status (01-REQ-40).
    // A shard without tests still writes its file, so the merge does not miss it (17-REQ-06).
    const emptyShard = this.sharded && !this.host.argv.includes('--list');
    if (this.testsStarted === 0 && !emptyShard) return undefined;
    if (this.check) {
      this.addNotRun(result.status);
      return this.endCheck(result);
    }
    let status = result.status;
    let outcome: Outcome;
    try {
      if (this.mode !== 'thresholds') this.addNotRun(status);
      if (this.passes > 1) status = await this.runPasses(result);
      if (this.confirmsInExtraPasses) await this.runConfirmation(status);
      outcome = this.sharded ? await this.finishShard({ status }) : await this.finish({ status });
    } catch (error) {
      this.recordInternalError('onEnd', error);
      outcome = this.fallbackOutcome({ status });
      if (this.sharded) outcome.evaluation.gateEnabled = false;
      for (const issue of outcome.toolErrors) {
        this.host.stderr.write(stderrIssue(issue, this.settings.packageVersion));
      }
    }
    const written = await this.writeOutcome(outcome);
    if (written !== null) {
      this.host.stdout.write(
        this.sharded ? shardOutcomeLine(outcome, written) : outcomeLine(outcome, written),
      );
    }
    // The last line of the output (09-REQ-32).
    if (this.next !== null) {
      this.host.stdout.write(nextLine(this.next, this.terminal()));
    }
    // A failed test in a later pass fails the command like in one run (04-REQ-64).
    const testsFailed = status === 'failed' && result.status === 'passed';
    return outcome.exitCode === 0 && !testsFailed ? undefined : { status: 'failed' };
  }

  /** Data of this pass for the first pass (02-REQ-36). */
  private passFile(status: FullResultLike['status'], finishedAt: Date): PassFile {
    const notRun = this.notRunOf(status);
    return {
      format: 'pw-perf-pass',
      schemaVersion: 1,
      toolVersion: this.settings.packageVersion,
      runId: this.runId,
      pass: { index: this.passIndex, total: this.passes },
      startedAt: this.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      status,
      tests: this.ownTests(),
      ...(notRun === null ? {} : { notRun }),
      counters: {
        testsStarted: this.testsStarted,
        notInstrumented: { ...this.notInstrumented },
        crashedTests: { ...this.crashedTests },
        withArtifacts: this.withArtifacts,
        instrumentedProjects: [...this.instrumentedProjects].sort(),
        projectsWithRequests: [...this.projectsWithRequests].sort(),
        projectsWithBrowserRequests: [...this.projectsWithBrowserRequests].sort(),
        browserTests: [...this.browserTests].sort(),
        requestCalls: this.requestCalls,
        pending: Object.fromEntries([...this.pending].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
      },
      warnings: this.warnings.slice(this.beginWarnings),
      toolErrors: this.toolErrors.slice(this.beginToolErrors),
      entries: this.aggregator.journal ?? [],
    };
  }

  private passPath(index: number): string {
    return this.host.io.resolvePath(this.reportDir(), passFileName(index));
  }

  /** onEnd of pass k > 1 (04-REQ-64): the pass file and one line, no evaluation. */
  private async endLaterPass(
    result: FullResultLike,
  ): Promise<{ status?: FullResultLike['status'] } | undefined> {
    const label = this.isConfirmationPass
      ? confirmationLabel(this.passIndex, this.passes - 1)
      : `pass ${String(this.passIndex)}/${String(this.passes)}`;
    const file = this.passFile(result.status, this.host.now());
    const path = this.passPath(this.passIndex);
    try {
      await this.host.io.writeJsonStable(path, file);
    } catch (error) {
      this.host.stderr.write(
        `${PACKAGE_NAME}: ${label}: the pass file could not be written to ${path}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return undefined;
    }
    const samples = file.entries.filter((e) => e[0] === 'r' || e[0] === 's').length;
    const main = this.isConfirmationPass ? this.passOneNotRun() : null;
    const measured = isMeasured(file.notRun, measuredSamples(file.entries, this.measured), main);
    const not = measured ? '' : ` — not measured (${notMeasuredCause(file.notRun ?? null)})`;
    this.info(
      `${label} done: ${plural(this.testsStarted, 'test')}, ${plural(samples, 'sample')}${not}.`,
    );
    return undefined;
  }

  /** The command of the next passes and its form as the user types it (04-REQ-63, 04-REQ-64). */
  private passCommandOf(): { command: ReturnType<typeof passCommand>; shown: string } {
    const info = this.host.io.readPackageInfo(this.host.cwd);
    const passInput = {
      execPath: this.host.execPath,
      argv: this.host.argv,
      env: this.scriptEnv(info.scripts),
      scripts: info.scripts,
    };
    const command = passCommand(passInput);
    // The command as the user types it, without absolute paths (04-REQ-64, 04-D-51).
    const shape = runShape(passInput);
    const pm = packageManager({
      userAgent: this.host.env['npm_config_user_agent'] ?? null,
      lockFiles: info.lockFiles,
    });
    return { command, shown: userCommand(pm, shape.script?.event ?? null, shape.tail) };
  }

  /**
   * Runs pass `index` of `total` with the command of the run and reads its pass file (04-REQ-64).
   * Adds RUN_PASS_SPAWN_FAILED, RUN_PASS_INTERRUPTED or RUN_PASS_FAILED; `rest` names the passes
   * that do not run after an interruption.
   */
  private async runOnePass(
    command: ReturnType<typeof passCommand>,
    index: number,
    total: number,
    label: string,
    rest: string,
  ): Promise<{
    status: ConfirmationPassInput['status'];
    file: PassFile | null;
    exitCode: number | null;
    startedAt: string;
    finishedAt: string;
  }> {
    const io = this.host.io;
    const startedAt = this.host.now().toISOString();
    const env = {
      ...this.host.env,
      ...writeModeState({ ...this.settings.mode, runId: this.runId, pass: { index, total } }),
    };
    const exit = await this.host.runPass(command, env);
    const finishedAt = this.host.now().toISOString();
    if (exit.error !== undefined) {
      this.toolErrors.push({
        code: 'RUN_PASS_SPAWN_FAILED',
        message: `${label} could not be started (${[command.file, ...command.args].join(' ')}): ${exit.error}`,
        hint: 'Check that the test command runs on its own; set run.passes to 1 to measure in one pass.',
      });
      return { status: 'spawn-failed', file: null, exitCode: null, startedAt, finishedAt };
    }
    if (exit.signal !== null || exit.code === 130 || exit.code === 143) {
      this.toolErrors.push({
        code: 'RUN_PASS_INTERRUPTED',
        message: `${label} was interrupted (${exit.signal ?? `exit code ${String(exit.code)}`}); ${rest}.`,
        hint: 'Run the measurement again; the evaluation of the completed passes is in the report.',
      });
      return { status: 'interrupted', file: null, exitCode: exit.code, startedAt, finishedAt };
    }
    const path = this.passPath(index);
    let text: string | null;
    try {
      text = await io.readTextFile(path);
    } catch {
      text = null;
    }
    const parsed =
      text === null
        ? { ok: false as const, reason: 'no pass file was written' }
        : parsePassFile(text, {
            toolVersion: this.settings.packageVersion,
            runId: this.runId,
            index,
            total,
          });
    if (!parsed.ok) {
      this.failedPasses.push(index);
      this.warnings.push({
        code: 'RUN_PASS_FAILED',
        message: `${label} produced no results (exit code ${String(exit.code)}: ${parsed.reason}), e.g. a setup step of the test script failed.`,
        hint: 'The evaluation uses the other passes; check the output of that pass above.',
      });
      return { status: 'no-data', file: null, exitCode: exit.code, startedAt, finishedAt };
    }
    return { status: 'completed', file: parsed.value, exitCode: exit.code, startedAt, finishedAt };
  }

  /**
   * pass-1.json of the first pass, for diagnosis and the confirmation passes (02-REQ-36). The
   * first write describes the main pass; later writes (before each further confirmation pass)
   * keep it and only refresh due: the journal is off by then (D-84).
   */
  private async writeFirstPassFile(
    status: FullResultLike['status'],
    due: DueCheck[] | null,
  ): Promise<void> {
    this.firstPassFile ??= this.passFile(status, this.host.now());
    const file: PassFile & { due?: { api: number; step: number } } = { ...this.firstPassFile };
    if (due !== null) {
      const keys = (kind: 'api' | 'step'): number =>
        new Set(due.filter((d) => d.kind === kind).map((d) => d.key)).size;
      file.due = { api: keys('api'), step: keys('step') };
    }
    try {
      await this.host.io.writeJsonStable(this.passPath(1), file);
    } catch {
      // The data of pass 1 stay in memory; the file is only for diagnosis.
    }
  }

  /**
   * Passes 2…N of the first pass (04-REQ-63, 04-REQ-64): writes pass-1.json, runs every further
   * pass with the same command and merges its pass file. Returns the status of the run. Passes
   * 2 … min(N, 1 + confirmationPasses) also confirm the main pass (09-REQ-15).
   */
  private async runPasses(result: FullResultLike): Promise<FullResultLike['status']> {
    let status = result.status;
    if (status !== 'passed' && status !== 'failed') return status;
    await this.writeFirstPassFile(status, null);
    // A shard keeps recording: the replayed passes go to the shard file too (17-REQ-10).
    if (!this.sharded) this.aggregator.journal = null;
    const total = this.passes;
    const { command, shown } = this.passCommandOf();
    // Passes not measured leave the data; the first measured pass has the role of pass 1 and the
    // next ones confirm it (04-REQ-81).
    const notMeasured: { index: number; n: NotRun | null; samples: boolean; failed: number }[] = [];
    let main: number | null = 1;
    const first = this.notRunOf(status) ?? undefined;
    if (!isMeasured(first, this.aggregator.empty ? 0 : 1, null)) {
      const samples = !this.aggregator.empty;
      notMeasured.push({ index: 1, n: first ?? null, samples, failed: this.ownTests().unexpected });
      this.failedPasses.push(1);
      this.completedPasses = 0;
      this.aggregator = this.createAggregator();
      if (this.sharded) this.aggregator.journal = [];
      main = null;
    }
    let used = 0;
    for (let index = 2; index <= total; index += 1) {
      const label = `pass ${String(index)}/${String(total)}`;
      this.info(`${label}: ${shown}`);
      const rest =
        index < total
          ? `passes ${String(index + 1)}–${String(total)} did not run`
          : 'it was the last pass';
      const ran = await this.runOnePass(command, index, total, label, rest);
      const file = ran.file;
      const samples = file === null ? 0 : measuredSamples(file.entries, this.measured);
      if (file !== null && !isMeasured(file.notRun, samples, null)) {
        notMeasured.push({
          index,
          n: file.notRun ?? null,
          samples: samples > 0,
          failed: file.tests.unexpected,
        });
        this.failedPasses.push(index);
        this.mergeData({ ...file, entries: [] });
        status = worseStatus(status, file.status);
        continue;
      }
      if (main !== null && used < this.maxConfirmationPasses) {
        used += 1;
        this.confirmationPasses.push({
          pass: index,
          shard: null,
          extra: false,
          status: ran.status,
          tests: ran.file === null ? null : { ...ran.file.tests },
          failedOnlyHere: 0,
          startedAt: ran.startedAt,
          finishedAt: ran.finishedAt,
          exitCode: ran.exitCode,
        });
      }
      if (ran.status === 'spawn-failed' || ran.status === 'interrupted') break;
      if (ran.file === null) continue;
      // Each pass starts the application again: its first calls are cold (08-REQ-41); its
      // samples belong to pass `index` (08-REQ-48).
      this.aggregator.newSegment(index, main === null ? 'main' : 'pass');
      main ??= index;
      this.mergePass(ran.file);
      status = worseStatus(status, ran.file.status);
    }
    this.mainPass = main ?? 1;
    const measured = this.completedPasses;
    const end = measured >= 3 ? ` The thresholds use the ${String(measured)} measured passes.` : '';
    for (const p of notMeasured) {
      const label = `Pass ${String(p.index)} of ${String(total)}`;
      this.warnings.push(passNotMeasuredWarning(label, p.n, p.samples, p.failed, end));
    }
    return status;
  }

  /**
   * Thresholds files of the run, read once (09-REQ-01): those withPerf() read and checked before
   * the tests (01-REQ-45) when their paths are relative to the same config directory, else read
   * now.
   */
  private async thresholds(): Promise<LoadedThresholds> {
    if (this.loadedThresholds !== null) return this.loadedThresholds;
    const early = this.settings.thresholds;
    if (early !== undefined && early.configDir === this.configDir) {
      this.loadedThresholds = early.files;
      return this.loadedThresholds;
    }
    const cfg = this.settings.config;
    this.loadedThresholds = await this.host.io.loadThresholds({
      configDir: this.configDir,
      dir: cfg.thresholds.dir,
      filePrefix: cfg.thresholds.filePrefix,
      env: cfg.run.env,
      steps: cfg.measure.steps.enabled,
      api: cfg.measure.api,
    });
    return this.loadedThresholds;
  }

  /** Options of dueChecks for this run (09-REQ-49). */
  private dueOptions(): Parameters<typeof dueChecks>[3] {
    return {
      mode: 'test',
      startedAt: this.startedAt.toISOString(),
      fatalToolError: this.fatal,
      workers: this.conditions.workers,
      confirmation: { enabled: this.settings.config.run.confirm, passes: [] },
    };
  }

  /**
   * Confirmation passes of a test run (04-REQ-76, 09-REQ-49): after the main pass, while time
   * checks that may block are exceeded in every pass so far, the whole test command runs again,
   * at most thresholds.method.confirmationPasses times. Each pass feeds a confirmation segment of
   * the aggregator; the evaluation at the end decides on all passes.
   */
  private async runConfirmation(status: FullResultLike['status']): Promise<void> {
    if (status !== 'passed' && status !== 'failed') return;
    this.aggregator.closeSegment();
    // A main pass that is not trustworthy is not confirmed (09-REQ-51): its result is code 3.
    const main = assessRun(
      { tests: this.testsResult(status), maxFailures: this.maxFailures },
      this.settings.config.gate,
    );
    if (main.toolErrors.length > 0 || this.toolErrors.length > 0 || this.fatal) return;
    const thresholds = await this.thresholds();
    const table: PassTable = { 1: this.aggregator.passData(1) };
    let due = dueChecks(table, thresholds, this.settings.config, this.dueOptions());
    if (due.checks.length === 0) return;
    const max = this.maxConfirmationPasses;
    const total = 1 + max;
    const { command, shown } = this.passCommandOf();
    // The main pass in memory is not journaled any more; its file is only for diagnosis.
    await this.writeFirstPassFile(status, due.checks);
    if (!this.sharded) this.aggregator.journal = null;
    const color = this.terminal().color;
    this.info(confirmationStartText(this.sortedKeys(due.checks), confirmationLabel(2, max), shown));
    for (let index = 2; index <= total; index += 1) {
      const label = confirmationLabel(index, max);
      const rest =
        index < total
          ? `${confirmationLabel(index + 1, max)} did not run`
          : 'it was the last confirmation pass';
      const before = due.checks;
      const ran = await this.runOnePass(command, index, total, label, rest);
      const record: ConfirmationPassInput = {
        pass: index,
        shard: this.shard?.current ?? null,
        extra: true,
        status: ran.status,
        tests: ran.file === null ? null : { ...ran.file.tests },
        failedOnlyHere: 0,
        startedAt: ran.startedAt,
        finishedAt: ran.finishedAt,
        exitCode: ran.exitCode,
      };
      this.confirmationPasses.push(record);
      if (ran.file === null) {
        if (ran.status === 'no-data') {
          this.info(confirmationNoDataText(label, ran.exitCode, uniqueDue(before)));
        }
        return;
      }
      // A confirmation pass that was not measured leaves the checks unresolved (04-REQ-81).
      const samples = measuredSamples(ran.file.entries, this.measured);
      if (!isMeasured(ran.file.notRun, samples, this.mainNotRun)) {
        const n = ran.file.notRun ?? null;
        Object.assign(record, { status: 'no-data', tests: null, cause: notMeasuredPassCause(n) });
        this.failedPasses.push(index);
        this.warnings.push(...ran.file.warnings);
        this.toolErrors.push(...ran.file.toolErrors);
        this.warnings.push(
          passNotMeasuredWarning(
            label.replace('confirmation', 'Confirmation pass'),
            n,
            samples > 0,
            ran.file.tests.unexpected,
            ' Slowdowns that needed this pass could not be confirmed.',
          ),
        );
        return;
      }
      this.aggregator.newSegment(index, 'confirmation');
      this.mergeConfirmation(ran.file);
      this.aggregator.closeSegment();
      const failed = this.aggregator.failedInConfirmation(index);
      record.failedOnlyHere = failed.length;
      const warning = failedInConfirmationWarning(index, max, failed, this.shard?.current ?? null);
      if (warning !== null) this.warnings.push(warning);
      table[index] = this.aggregator.passData(index);
      due = dueChecks(table, thresholds, this.settings.config, this.dueOptions());
      this.info(this.confirmationLine(label, index, total, before, due.pending, table, color));
      if (due.checks.length === 0) return;
      await this.writeFirstPassFile(status, due.checks);
    }
  }

  /** Keys of the checks by actual / limit descending (04-REQ-76). */
  private sortedKeys(checks: readonly DueCheck[]): DueCheck[] {
    // A key with two exceeded rules is ordered by the larger ratio.
    const ratio = (check: DueCheck): number =>
      Math.max(
        ...checks.filter((c) => c.kind === check.kind && c.key === check.key).map((c) => c.ratio),
      );
    return uniqueDue(checks).sort((a, b) => ratio(b) - ratio(a) || compareKeys(a, b));
  }

  /** The line after confirmation pass `index` (04-REQ-76, point 4). */
  private confirmationLine(
    label: string,
    index: number,
    total: number,
    before: readonly DueCheck[],
    pending: readonly DueCheck[],
    table: PassTable,
    color: boolean,
  ): string {
    const still = uniqueDue(pending);
    const isStill = (k: DueCheck): boolean =>
      still.some((s) => s.kind === k.kind && s.key === k.key);
    const dropped = uniqueDue(before).filter((k) => !isStill(k));
    return confirmationResultText(
      {
        label,
        still,
        back: dropped.filter((k) => table[index]?.[k.kind][k.key] !== undefined),
        noData: dropped.filter((k) => table[index]?.[k.kind][k.key] === undefined),
        next:
          index < total
            ? {
                label: confirmationLabel(index + 1, total - 1),
                command: this.passCommandOf().shown,
              }
            : null,
        total,
      },
      (text, style) => paint(text, style, color),
    );
  }

  /**
   * Adds the data of a confirmation pass (04-REQ-76): its samples feed only the per-pass data;
   * the counters of the end-of-run warnings and its issues are merged, its test counts are not
   * (02-REQ-37, 09-REQ-54).
   */
  private mergeConfirmation(file: PassFile): void {
    const tests = { ...this.mergedTests };
    const started = this.testsStarted;
    this.mergeData(file);
    Object.assign(this.mergedTests, tests);
    this.testsStarted = started;
    this.completedPasses += 1;
  }

  /** Adds the data of a later pass to this run (04-REQ-64). */
  private mergePass(file: PassFile): void {
    this.mergeData(file);
    this.completedPasses += 1;
  }

  /** Adds the samples, counters and issues of a pass or shard file to this run. */
  private mergeData(
    file: Pick<PassFile, 'entries' | 'tests' | 'counters' | 'warnings' | 'toolErrors'>,
  ): void {
    replayEntries(this.aggregator, file.entries);
    for (const name of ['expected', 'unexpected', 'flaky', 'skipped'] as const) {
      this.mergedTests[name] += file.tests[name];
    }
    const c = file.counters;
    this.testsStarted += c.testsStarted;
    Object.assign(this.notInstrumented, c.notInstrumented);
    Object.assign(this.crashedTests, c.crashedTests);
    this.withArtifacts += c.withArtifacts;
    for (const p of c.instrumentedProjects) this.instrumentedProjects.add(p);
    for (const p of c.projectsWithRequests) this.projectsWithRequests.add(p);
    for (const p of c.projectsWithBrowserRequests ?? []) this.projectsWithBrowserRequests.add(p);
    for (const id of c.browserTests ?? []) this.browserTests.add(id);
    this.requestCalls += c.requestCalls ?? 0;
    for (const [key, n] of Object.entries(c.pending)) {
      this.pending.set(key, (this.pending.get(key) ?? 0) + n);
    }
    this.warnings.push(...file.warnings);
    this.toolErrors.push(...file.toolErrors);
  }

  private async finish(result: FullResultLike): Promise<Outcome> {
    const cfg = this.settings.config;
    const io = this.host.io;
    // A merge ends when its last shard ended, not when the merge job runs (17-REQ-16).
    const finishedAt = this.merging?.finishedAt ?? this.host.now();
    const warnings = [...this.warnings, ...this.runWarnings()];
    const toolErrors = [...this.toolErrors];

    const aggregates = this.aggregator.finalize();
    warnings.push(
      ...aggregates.issues,
      ...detectKeyExplosion(Object.keys(aggregates.endpoints), this.aggregator.navigationKeys()),
      ...this.steps.issues(Object.keys(aggregates.steps)),
    );
    // Quoted values that vary between runs or passes, after the 06-REQ-26 warnings (06-REQ-40).
    // A measure-only run has neither a file nor passes to compare with (20-REQ-08).
    const quoted = this.measureOnly
      ? null
      : this.steps.quotedValues(
          aggregates,
          this.mode === 'test'
            ? { mode: 'test', file: (await this.thresholds()).step }
            : { mode: 'thresholds', measuredPasses: this.completedPasses },
        );
    if (quoted !== null) warnings.push(quoted.issue);
    const pending = this.pendingWarning();
    if (pending !== null) warnings.push(pending);
    // Mocked responses and long polling, right after the pending requests (09-REQ-66).
    warnings.push(...trafficIssues(aggregates.endpoints, aggregates.routed));
    const tests = this.testsResult(result.status);
    // A run that measured nothing because of a failed dependency has one error (D-85).
    const noPassMeasured =
      this.merging === null &&
      this.mode === 'thresholds' &&
      this.completedPasses === 0 &&
      this.failedPasses.length > 0;
    const nothingMeasured =
      this.merging === null &&
      (noPassMeasured || toolErrors.some((issue) => issue.code === 'TESTS_NOT_RUN'));
    const assessment = assessRun(
      { tests, maxFailures: this.maxFailures, nothingMeasured, measureOnly: this.measureOnly },
      cfg.gate,
    );
    warnings.push(...assessment.warnings);
    toolErrors.push(...assessment.toolErrors);
    // maxFailures stops each shard on its own, so it is compared per shard (17-REQ-15).
    if (!toolErrors.some((issue) => issue.code === 'RUN_INCOMPLETE')) {
      for (const shard of this.merging?.input.shards ?? []) {
        const stopped = assessRun(
          {
            tests: { status: shard.status, ...shard.tests },
            maxFailures: shard.maxFailures,
            measureOnly: this.measureOnly,
          },
          { maxFailedTestShare: 1 },
        ).toolErrors.find((issue) => issue.code === 'RUN_INCOMPLETE');
        if (stopped !== undefined) {
          toolErrors.push({
            ...stopped,
            message: `Shard ${String(shard.shard.current)}/${String(shard.shard.total)}: ${stopped.message}`,
          });
          break;
        }
      }
    }

    const location = {
      configDir: this.configDir,
      dir: cfg.thresholds.dir,
      filePrefix: cfg.thresholds.filePrefix,
      env: cfg.run.env,
      steps: cfg.measure.steps.enabled,
      api: cfg.measure.api,
    };
    const loaded = this.measureOnly ? null : await this.thresholds();
    const evaluation = await this.evaluation(aggregates, quoted?.keys ?? []);
    const missingShard = (this.merging?.input.missing.length ?? 0) > 0;
    warnings.push(
      ...notRunWarnings(
        evaluation.warnings.filter(
          (issue) => !missingShard || !MISSING_SHARD_WARNINGS.has(issue.code),
        ),
        warnings,
        toolErrors,
        tests.unexpected,
        noPassMeasured,
      ),
    );
    toolErrors.push(...evaluation.toolErrors);
    // A confirmation pass that stopped does not hide a confirmed regression (09-REQ-72 point 2,
    // D-82): its RUN_PASS_INTERRUPTED / RUN_PASS_SPAWN_FAILED are warnings when the run fails anyway.
    if (this.mode === 'test') {
      const placed = placeConfirmationStops(toolErrors, evaluation);
      toolErrors.splice(0, toolErrors.length, ...placed.toolErrors);
      warnings.push(...placed.warnings);
    }
    const build = (): RunReport =>
      buildRunReport(
        this.reportInput(result.status, finishedAt, aggregates, evaluation, warnings, toolErrors),
      );
    let report = build();

    const reportDir = this.reportDir();
    const paths: Outcome['paths'] = {
      reportJson: null,
      reportHtml: null,
      thresholds: [],
      thresholdsDiff: null,
    };

    // Thresholds mode: derive from this report, write changed files and the diff (10).
    let diffs: ThresholdsDiff[] = [];
    let diffPaths: string[] = [];
    if (this.mode === 'thresholds' && loaded !== null) {
      const derived = await this.deriveAndWrite(
        report,
        loaded,
        location,
        paths,
        warnings,
        toolErrors,
      );
      diffs = derived.diffs;
      diffPaths = derived.paths;
      report = build();
    }

    const writeJson = async (): Promise<boolean> => {
      try {
        const path = io.resolvePath(reportDir, 'report.json');
        await io.writeJsonStable(path, report);
        paths.reportJson = path;
        return true;
      } catch (error) {
        toolErrors.push({
          code: 'REPORT_WRITE_FAILED',
          message: `The run report could not be written to ${reportDir}: ${error instanceof Error ? error.message : String(error)}`,
          hint: 'Check that report.dir is writable.',
        });
        report = build();
        return false;
      }
    };
    await writeJson();
    if (cfg.report.html) {
      const issue = await this.writeHtml(report, io.resolvePath(reportDir, 'report.html'), paths);
      if (issue !== null) {
        // The JSON report stays and records the HTML error (11, chapter 12; exit code 3).
        toolErrors.push(issue);
        report = build();
        if (paths.reportJson !== null) await writeJson();
      }
    }
    // junit.xml in test mode after report.html, before outcome.json (16-REQ-03, 16-REQ-14).
    if (this.mode === 'test' && cfg.report.junit) {
      const junit = await writeJunitFile(io, report, reportDir, this.options.buildJunit);
      if ('issue' in junit) {
        // report.json is written again with the error (16-REQ-16; exit code 3).
        toolErrors.push(junit.issue);
        report = build();
        if (paths.reportJson !== null) await writeJson();
      }
    }

    // Thresholds of the wizard's check go to a temporary folder (04-REQ-58).
    const temporary = this.settings.mode.thresholdsDir !== undefined;
    const commands = this.commands();
    const hint = { report, commands, written: this.written, temporary };
    // summary.md after the other reports, so its verdict has their errors (19-REQ-02).
    const summaryIssues = await writeSummaryFile(
      io,
      () =>
        (this.options.buildSummary ?? buildSummaryMarkdown)({
          report,
          next: nextHint({ ...hint, mark: markCode }),
          thresholdsCommand: commands.thresholds,
          files:
            loaded === null ? [] : diffs.map((diff) => ({ path: loaded[diff.kind].path, diff })),
          html: paths.reportHtml !== null,
          diffFile: paths.thresholdsDiff !== null,
          setupCheck: temporary,
        }),
      reportDir,
      this.jobSummaryPath(temporary),
    );
    if (summaryIssues.length > 0) {
      // A warning in report.json and the console; the exit code stays (19-REQ-13).
      warnings.push(...summaryIssues);
      report = build();
      if (paths.reportJson !== null) await writeJson();
    }

    const { width, color } = this.terminal();
    this.host.stdout.write(
      formatSummary(report, {
        width,
        color,
        ascii: asciiTerminal(this.host.env),
        html: paths.reportHtml !== null,
        reportDir,
        thresholdsCommand: commands.thresholds,
      }),
    );
    const noSteps = this.steps.noStepsLine(
      Object.keys(aggregates.steps),
      this.mode,
      Object.keys(aggregates.endpoints).length,
    );
    if (noSteps !== null) this.host.stdout.write(noSteps);
    if (diffs.length > 0) {
      this.host.stdout.write(
        formatThresholdsDiff(diffs, {
          // The check's temporary folder is shown absolute, not as ../../… (10, chapter 9.1).
          paths: diffPaths.map((p) => (temporary ? p : io.relativeSlashPath(this.host.cwd, p))),
          width,
          color,
          prune: this.pruned,
          subset: this.testFilterArgs().length > 0,
          // Absolute, like the Report line of the summary (10, chapter 9.1; 09-REQ-30).
          diffPath: paths.thresholdsDiff,
          temporary,
          ascii: asciiTerminal(this.host.env),
        }),
      );
    }
    this.next = nextHint({ ...hint, report });
    return buildOutcome(report, paths);
  }

  /** The evaluation against the thresholds files (09); a measure-only run has none (20-REQ-06). */
  private async evaluation(
    aggregates: Aggregates,
    quotedStepKeys: readonly string[],
  ): Promise<Evaluation> {
    if (this.mode === 'measure') return withoutEvaluation(aggregates);
    const cfg = this.settings.config;
    return evaluate(aggregates, await this.thresholds(), cfg, {
      mode: this.mode,
      env: cfg.run.env,
      fatalToolError: this.fatal,
      source: this.source(),
      startedAt: this.startedAt.toISOString(),
      // The aggregate of a test run covers its main pass only (09-REQ-40, 09-REQ-54).
      passes: this.mode === 'test' ? 1 : this.completedPasses,
      mainPass: this.mainPass,
      workers: this.conditions.workers,
      toolVersion: this.settings.packageVersion,
      ...(this.mode === 'test' ? { thresholdsCommand: this.commands().thresholds } : {}),
      workersCause: { cores: this.settings.workers?.cores ?? null },
      confirmation: { enabled: cfg.run.confirm, passes: this.passesForEvaluation() },
      quotedStepKeys: [...quotedStepKeys],
      ...(this.merging !== null && this.mode === 'test'
        ? {
            shardTimeChecks: this.merging.input.shards.map((shard) => ({
              shard: shard.shard.current,
              timeChecks: shard.timeChecks,
              environment: shard.environment,
              confirmation: shard.confirmation,
            })),
          }
        : {}),
    });
  }

  /**
   * The file of the GitHub Actions job summary, or null: not set, turned off with
   * report.jobSummary or PW_PERF_JOB_SUMMARY (19-REQ-12), or the wizard's check (19-REQ-10).
   */
  private jobSummaryPath(setupCheck: boolean): string | null {
    const enabled = this.settings.mode.jobSummary ?? this.settings.config.report.jobSummary;
    const path = this.host.env[JOB_SUMMARY_ENV] ?? '';
    return enabled && !setupCheck && path !== '' ? path : null;
  }

  /**
   * Passes used as confirmation in the evaluation (09-REQ-50): of this run, or in a merge the
   * confirmation passes of all shards, by shard and pass (17-REQ-29).
   */
  private passesForEvaluation(): ConfirmationPassInput[] {
    if (this.merging === null || this.mode !== 'test') return [...this.confirmationPasses];
    return this.merging.input.shards
      .flatMap((shard) =>
        shard.confirmation.map((pass) => ({ ...pass, shard: shard.shard.current })),
      )
      .sort((a, b) => (a.shard ?? 0) - (b.shard ?? 0) || a.pass - b.pass);
  }

  /**
   * Time checks of the keys of this shard with their confirmation (17-REQ-28): evaluated on the
   * data of the shard like a run without shards; empty in a thresholds run.
   */
  private async shardTimeChecks(
    shard: number,
  ): Promise<Pick<ShardFile, 'timeChecks' | 'environment' | 'confirmation'>> {
    const empty = { timeChecks: { api: {}, step: {} }, environment: [], confirmation: [] };
    if (this.mode !== 'test') return empty;
    const cfg = this.settings.config;
    const loaded = await this.thresholds();
    // An invalid thresholds file: the shard does not evaluate; the merge reports it (09-REQ-02).
    if (loaded.api.status === 'invalid' || loaded.step.status === 'invalid') return empty;
    const evaluation = evaluate(this.aggregator.finalize(), loaded, cfg, {
      mode: this.mode,
      env: cfg.run.env,
      fatalToolError: this.fatal,
      source: this.source(),
      startedAt: this.startedAt.toISOString(),
      // The aggregate of a test run covers its main pass only (09-REQ-40, 09-REQ-54).
      passes: this.mode === 'test' ? 1 : this.completedPasses,
      mainPass: this.mainPass,
      workers: this.conditions.workers,
      confirmation: { enabled: cfg.run.confirm, passes: [...this.confirmationPasses] },
    });
    const timeChecks: ShardFile['timeChecks'] = { api: {}, step: {} };
    for (const kind of ['api', 'step'] as const) {
      for (const [key, evaluated] of Object.entries(evaluation.perKey[kind])) {
        const checks = evaluated.checks.flatMap((check): ShardTimeCheck[] => {
          if (check.rule !== 'median' && check.rule !== 'maxMedian') return [];
          const { blocking: _blocking, confirmation, ...rest } = check;
          const time = { ...rest, observed: null } as Omit<ShardTimeCheck, 'confirmation'>;
          return [
            {
              ...time,
              confirmation: {
                ...confirmation,
                shard: confirmation.shard === null ? null : shard,
              },
            },
          ];
        });
        if (checks.length > 0) timeChecks[kind][key] = checks;
      }
    }
    return {
      timeChecks,
      environment: evaluation.environment.map((factor) => ({ ...factor, shard })),
      confirmation: evaluation.confirmation.passes.map((pass) => ({ ...pass, shard })),
    };
  }

  /** Data of this shard for the merge (17-REQ-10). */
  private shardFile(
    status: FullResultLike['status'],
    finishedAt: Date,
    shard: { current: number; total: number },
    checks: Pick<ShardFile, 'timeChecks' | 'environment' | 'confirmation'>,
  ): ShardFile {
    const io = this.host.io;
    const cwd = this.host.cwd;
    const { status: _, ...tests } = this.testsResult(status);
    return {
      format: 'pw-perf-shard',
      schemaVersion: 1,
      toolVersion: this.settings.packageVersion,
      playwrightVersion: this.playwrightVersion,
      shard: { ...shard },
      runId: this.runId,
      mode: this.mode,
      env: this.settings.config.run.env,
      prune: this.settings.mode.prune === true,
      testFilter: testFilters(testArgsFromArgv(this.host.argv)).length > 0,
      maxFailures: this.maxFailures,
      paths: {
        configDir: io.relativeSlashPath(cwd, this.configDir),
        configFile:
          this.configFile === undefined
            ? ''
            : io.relativeSlashPath(this.configDir, this.configFile),
        reportDir: io.relativeSlashPath(cwd, this.reportDir()),
      },
      config: this.settings.snapshot,
      normalization: this.normalization,
      stepNormalization: this.steps.fingerprint(),
      projects: {
        measured: [...this.measured].sort(),
        dependencies: [...this.dependencyOnly].sort(),
      },
      startedAt: this.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      status,
      passes: {
        planned: this.passes,
        completed: this.completedPasses,
        failed: [...this.failedPasses].sort((a, b) => a - b),
      },
      host: this.hostInfo,
      ci: this.ciInfo,
      // Without requestOnly: the merge decides it from the counters of all shards (02-REQ-42).
      runConditions: structuredClone(this.conditions),
      ...(this.settings.workers === undefined ? {} : { workers: this.settings.workers }),
      tests,
      counters: {
        testsStarted: this.testsStarted,
        notInstrumented: { ...this.notInstrumented },
        crashedTests: { ...this.crashedTests },
        withArtifacts: this.withArtifacts,
        instrumentedProjects: [...this.instrumentedProjects].sort(),
        projectsWithRequests: [...this.projectsWithRequests].sort(),
        projectsWithBrowserRequests: [...this.projectsWithBrowserRequests].sort(),
        browserTests: [...this.browserTests].sort(),
        requestCalls: this.requestCalls,
        pending: Object.fromEntries([...this.pending].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
      },
      beginWarnings: this.warnings.slice(0, this.beginWarnings),
      beginToolErrors: this.toolErrors.slice(0, this.beginToolErrors),
      // The step redactions stay in this process; their warning travels with the file (06-REQ-37).
      warnings: [...this.warnings.slice(this.beginWarnings), ...this.steps.issues([])],
      toolErrors: this.toolErrors.slice(this.beginToolErrors),
      ...checks,
      entries: this.aggregator.journal ?? [],
    };
  }

  /**
   * End of a shard (17-REQ-05…08): the shard file and the shard summary, no evaluation, no report
   * and no thresholds files. The outcome has exit code 0, or 3 with tool errors.
   */
  private async finishShard(result: FullResultLike): Promise<Outcome> {
    const shard = this.shard as { current: number; total: number };
    const io = this.host.io;
    const finishedAt = this.host.now();
    const file = this.shardFile(
      result.status,
      finishedAt,
      shard,
      await this.shardTimeChecks(shard.current),
    );
    const toolErrors = [...this.toolErrors];
    // The merge reports RUN_INCOMPLETE from the shard status; here it only sets exit code 3.
    toolErrors.push(
      ...assessRun(
        { tests: this.testsResult(result.status), maxFailures: 0, measureOnly: this.measureOnly },
        { maxFailedTestShare: 1 },
      ).toolErrors,
    );
    const path = io.resolvePath(this.reportDir(), shardFileName(shard));
    try {
      await io.writeJsonStable(path, file);
    } catch (error) {
      toolErrors.push({
        code: 'SHARD_WRITE_FAILED',
        message: `The shard file could not be written to ${path}: ${error instanceof Error ? error.message : String(error)}`,
        hint: 'Check that report.dir is writable; the merge needs the file of every shard.',
      });
    }
    const samples = { api: 0, step: 0 };
    for (const entry of file.entries) {
      if (entry[0] === 'r') samples.api += 1;
      else if (entry[0] === 's') samples.step += 1;
    }
    const { width, color } = this.terminal();
    const warnings = collapseIssues([...file.beginWarnings, ...file.warnings]).length;
    this.host.stdout.write(
      formatShardSummary(
        {
          packageName: 'pw-perf',
          toolVersion: this.settings.packageVersion,
          shard,
          tests: this.passTests,
          passes: this.passes,
          samples,
          data: io.relativeSlashPath(this.host.cwd, path),
          warnings,
          toolErrors: collapseIssues(toolErrors),
        },
        { width, color, ascii: asciiTerminal(this.host.env) },
      ),
    );
    this.next =
      toolErrors.length > 0
        ? null
        : `when all ${String(shard.total)} shards are done, run ${MERGE_COMMAND} in the merge job`;
    return {
      schemaVersion: SCHEMA_VERSIONS.outcome,
      runId: this.runId,
      mode: this.mode,
      exitCode: toolErrors.length > 0 ? 3 : 0,
      tests: { status: result.status },
      evaluation: {
        status: this.measureOnly ? 'none' : toolErrors.length > 0 ? 'error' : 'passed',
        gateEnabled: false,
      },
      toolErrors: collapseIssues(toolErrors),
      paths: { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null },
    };
  }

  /**
   * The shard merge (17-REQ-15…20): replays the shard files in one aggregator, each shard a new
   * segment for the cold samples, and finishes like the first pass of a run without shards.
   * Writes outcome.json and returns its exit code.
   */
  async merge(input: MergeInput): Promise<number> {
    const first = input.shards[0];
    if (first === undefined) throw new Error('merge without shard files');
    const io = this.host.io;
    const latest = input.shards.reduce(
      (max, shard) => (shard.finishedAt > max ? shard.finishedAt : max),
      first.finishedAt,
    );
    const earliest = input.shards.reduce(
      (min, shard) => (shard.startedAt < min ? shard.startedAt : min),
      first.startedAt,
    );
    this.merging = { input, finishedAt: new Date(latest) };
    this.startedAt = new Date(earliest);
    this.configDir = input.configDir;
    this.configFile =
      first.paths.configFile === ''
        ? undefined
        : io.resolvePath(input.configDir, first.paths.configFile);
    this.suite = io.readSuite(this.configDir, this.configFile);
    this.playwrightVersion = first.playwrightVersion;
    this.normalization = first.normalization;
    this.conditions = first.runConditions;
    this.measured = new Set(first.projects.measured);
    this.dependencyOnly = new Set(first.projects.dependencies);
    // The machine that measured; the link of the merge job when it runs in CI (17-REQ-16).
    this.hostInfo = first.host;
    this.ciInfo = this.host.ci ?? first.ci;
    this.aggregator = this.createAggregator();

    // beginWarnings equal in several shards once, then the warnings of the shards (17-REQ-16).
    const seen = new Set<string>();
    for (const shard of input.shards) {
      for (const issue of shard.beginWarnings) {
        const id = `${issue.code}\u0000${issue.message}`;
        if (seen.has(id)) continue;
        seen.add(id);
        this.warnings.push(issue);
      }
    }
    const seenErrors = new Set<string>();
    for (const shard of input.shards) {
      for (const issue of shard.beginToolErrors) {
        const id = `${issue.code}\u0000${issue.message}`;
        if (seenErrors.has(id)) continue;
        seenErrors.add(id);
        this.toolErrors.push(issue);
      }
    }
    // passes.completed is the smallest of the shards, failed the union (17-REQ-16).
    this.completedPasses = Math.min(...input.shards.map((shard) => shard.passes.completed));
    let status: FullResultLike['status'] = 'passed';
    const failed = new Set<number>();
    for (const shard of input.shards) {
      // Every shard starts with its pass 1; its pass boundaries follow in its entries (08-REQ-48).
      this.aggregator.newSegment(1);
      this.mergeData(shard);
      for (const n of shard.passes.failed) failed.add(n);
      status = worseStatus(status, shard.status);
    }
    this.failedPasses.push(...[...failed].sort((a, b) => a - b));
    this.warnings.push(...input.warnings);
    this.toolErrors.push(...input.toolErrors);

    let outcome: Outcome;
    try {
      outcome = await this.finish({ status });
    } catch (error) {
      this.toolErrors.push({
        code: 'MERGE_INTERNAL_ERROR',
        message: `Unexpected error in the merge: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        hint: 'This is a bug in the package; please report it with the message above.',
      });
      outcome = { ...this.fallbackOutcome({ status }) };
      for (const issue of outcome.toolErrors) {
        this.host.stderr.write(stderrIssue(issue, this.settings.packageVersion));
      }
    }
    const written = await this.writeOutcome(outcome);
    if (written !== null) this.host.stdout.write(mergeOutcomeLine(outcome, written));
    if (this.next !== null) this.host.stdout.write(nextLine(this.next, this.terminal()));
    return outcome.exitCode;
  }

  private countCheck(test: TestLike, result: ResultLike, measured: boolean): void {
    const c = this.checkRun;
    const duration = result.duration ?? 0;
    if (!measured) {
      c.setupMs += duration;
      return;
    }
    if (result.status === 'skipped') {
      c.skipped += 1;
      return;
    }
    c.ran += 1;
    if (result.status === 'passed' || result.status === test.expectedStatus) c.passed += 1;
    else c.failed += 1;
    c.durations.push(duration);
    const project = projectName(test);
    c.tests.set(project, (c.tests.get(project) ?? 0) + 1);
  }

  /** onEnd of a check (04-REQ-50, 04-REQ-53): output, no report, no files, no outcome.json. */
  private async endCheck(
    result: FullResultLike,
  ): Promise<{ status?: FullResultLike['status'] } | undefined> {
    let outcome: Outcome;
    try {
      outcome = await this.finishCheck(result);
    } catch (error) {
      this.recordInternalError('onEnd', error);
      outcome = {
        ...this.fallbackOutcome(result),
        mode: 'check',
        evaluation: { status: 'error', gateEnabled: false },
      };
    }
    // The state directory of the test selection (04-REQ-49).
    if (this.settings.mode.runId !== undefined) {
      try {
        this.host.io.removeTempDirSync(checkStateDirName(this.settings.mode.runId));
      } catch {
        // A left-over file in the temporary directory is harmless.
      }
    }
    if (this.next !== null) this.host.stdout.write(nextLine(this.next, this.terminal()));
    return outcome.exitCode === 0 ? undefined : { status: 'failed' };
  }

  private async finishCheck(result: FullResultLike): Promise<Outcome> {
    const cfg = this.settings.config;
    const config = this.configLike;
    const c = this.checkRun;
    const aggregates = this.aggregator.finalize();
    const tests = this.testsResult(result.status);
    // With ten tests one failure is 10%: a check never has TESTS_FAILED_TOO_MANY (04-REQ-53).
    const assessment = assessRun(
      { tests, maxFailures: this.maxFailures },
      { maxFailedTestShare: 1 },
    );
    const toolErrors = [...this.toolErrors, ...assessment.toolErrors];
    const baseUrls = this.conditions.projects.map((p, i) => ({
      project: p,
      baseURL: config?.projects[i]?.use.baseURL ?? null,
    }));
    const warnings: Issue[] = [
      ...this.warnings,
      ...this.runWarnings(),
      ...assessment.warnings,
      ...aggregates.issues,
      ...detectKeyExplosion(Object.keys(aggregates.endpoints), this.aggregator.navigationKeys()),
      ...this.steps.issues(Object.keys(aggregates.steps)),
      // A check is where mocks and long polling show up first (04-REQ-52, 09-REQ-66).
      ...trafficIssues(aggregates.endpoints, aggregates.routed),
    ];
    // An unset baseURL is reported only by a check (03-REQ-21).
    const unset = baseUrls
      .filter(
        (b) => b.project.role === 'measured' && (b.baseURL === null || b.baseURL === undefined),
      )
      .map((b) => b.project.name);
    if (unset.length > 0) {
      warnings.push({
        code: 'CONFIG_BASEURL_EMPTY',
        message: `Measured ${unset.length === 1 ? 'project' : 'projects'} ${unset.join(', ')} ${unset.length === 1 ? 'has' : 'have'} no use.baseURL.`,
        hint: this.baseUrlHint('check'),
      });
    }
    const keys = cfg.keys;
    const baseOrigins = baseUrls.flatMap((b) =>
      b.project.role === 'measured' && typeof b.baseURL === 'string' ? [b.baseURL] : [],
    );
    const candidates = [
      ...aggregates.origins.map((o) => o.origin),
      ...baseOrigins.flatMap((u) => {
        try {
          return [new URL(u).origin];
        } catch {
          return [];
        }
      }),
    ];
    const baseSet = new Set(
      baseOrigins.flatMap((u) => (URL.canParse(u) ? [new URL(u).origin] : [])),
    );
    const random = randomHostIssue(
      [...new Set(candidates)]
        .filter((o) => !coveredByOrigins(keys.origins, o))
        .map((origin) => ({ origin, base: baseSet.has(origin) })),
    );
    if (random !== null) warnings.push(random);

    const patterns = compileHostPatterns(keys.origins);
    const exact = new Set(
      Object.keys(keys.origins)
        .filter((k) => !isHostPattern(k))
        .flatMap((k) => (URL.canParse(k) ? [new URL(k).origin] : [])),
    );
    const origins = [...aggregates.origins]
      .sort((a, b) => b.requestCount - a.requestCount || (a.origin < b.origin ? -1 : 1))
      .map((o) => {
        const pattern = URL.canParse(o.origin)
          ? matchingPattern(patterns, new URL(o.origin))
          : null;
        const source = exact.has(o.origin)
          ? 'keys.origins'
          : pattern !== null
            ? `keys.origins pattern ${pattern.canonical}`
            : baseSet.has(o.origin)
              ? 'baseURL'
              : 'host';
        return { origin: o.origin, label: o.label, requests: o.requestCount, source };
      });
    const topKeys = [
      ...Object.entries(aggregates.endpoints).map(([key, a]) => ({
        kind: 'api' as const,
        key,
        samples: a.count,
        tests: a.testCount,
      })),
      ...Object.entries(aggregates.steps).map(([key, a]) => ({
        kind: 'step' as const,
        key,
        samples: a.count,
        tests: a.testCount,
      })),
    ]
      .sort(
        (a, b) =>
          b.samples - a.samples ||
          (a.kind === b.kind ? 0 : a.kind === 'api' ? -1 : 1) ||
          (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
      )
      .slice(0, 10);

    const location = {
      configDir: this.configDir,
      dir: cfg.thresholds.dir,
      filePrefix: cfg.thresholds.filePrefix,
      env: cfg.run.env,
      steps: cfg.measure.steps.enabled,
      api: cfg.measure.api,
    };
    const loaded = await this.host.io.loadThresholds(location);
    const kindsWithKeys = {
      api: Object.keys(aggregates.endpoints).length > 0,
      step: Object.keys(aggregates.steps).length > 0,
    };
    const kindOn = { api: cfg.measure.api, step: cfg.measure.steps.enabled };
    const thresholdsFiles = (['api', 'step'] as const)
      .filter((kind) => kind === 'api' || kindsWithKeys.step || !kindOn.step)
      .map((kind) => {
        const file = loaded[kind];
        if (!kindOn[kind]) return { kind, name: file.path, state: 'not used' };
        const entries = file.status === 'loaded' ? Object.keys(file.file.entries).length : 0;
        // A 1.x file with entries needs a thresholds run (04-REQ-50 point 6, D-62).
        const legacy = file.status === 'loaded' && file.legacy !== undefined && entries > 0;
        const state =
          file.status === 'loaded'
            ? `${String(entries)} entries${legacy ? ' (from 1.x: derive them again)' : ''}`
            : file.status === 'missing'
              ? 'missing'
              : `invalid (${file.issues[0]?.code ?? 'SCHEMA_VALIDATION_FAILED'})`;
        return { kind, name: file.path, state };
      });
    // A file without entries (the wizard's empty file, 04-REQ-75) or a 1.x file (09-REQ-32 row 3)
    // still needs a thresholds run.
    const missingFile = (['api', 'step'] as const).some((kind) => {
      const file = loaded[kind];
      return (
        kindsWithKeys[kind] &&
        (file.status !== 'loaded' ||
          Object.keys(file.file.entries).length === 0 ||
          file.legacy !== undefined)
      );
    });

    const meanMs =
      c.durations.length === 0 ? null : c.durations.reduce((a, b) => a + b, 0) / c.durations.length;
    // The package reporter by its short name, not by the path withPerf() adds.
    const reporters = (config?.reporter ?? []).map(([name]) =>
      /playwright-performance-regression|[\\/]dist[\\/]reporter\.c?js$/u.test(name)
        ? 'pw-perf'
        : name,
    );
    const { width, color } = this.terminal();
    this.host.stdout.write(
      formatCheckSummary(
        {
          packageName: 'pw-perf',
          toolVersion: this.settings.packageVersion,
          ran: c.ran,
          selected: c.selected,
          passed: c.passed,
          failed: c.failed,
          skippedByCheck: c.skipped,
          projects: this.conditions.projects.map((p, i) => ({
            name: p.name,
            role: p.role,
            browserName: p.browserName,
            requestOnly: this.requestOnly(p),
            baseURL: config?.projects[i]?.use.baseURL ?? null,
            requests: c.requests.get(p.name) ?? 0,
            tests: c.tests.get(p.name) ?? 0,
          })),
          reporters: {
            kept: reporters,
            replaced: this.settings.runConditions.replacedReporters,
            removed: this.settings.runConditions.removedReporters,
          },
          requests: aggregates.origins.reduce((n, o) => n + o.requestCount, 0),
          apiKeys: Object.keys(aggregates.endpoints).length,
          stepKeys: Object.keys(aggregates.steps).length,
          origins,
          topKeys,
          thresholdsFiles,
          warnings: collapseIssues(warnings),
          toolErrors: collapseIssues(toolErrors),
          // 04-REQ-51, 04-REQ-80: the runs use the workers the package sets, also when the check
          // ran with --workers; a thresholds run uses W_f.
          estimate: estimateText({
            tests: c.selected,
            workers: this.settings.workers?.workers ?? this.conditions.workers,
            ...(this.settings.workers === undefined
              ? {}
              : { thresholdsWorkers: this.settings.workers.forced }),
            confirmationPasses: cfg.run.confirm ? this.maxConfirmationPasses : null,
            passesThresholds: cfg.run.passes.thresholds,
            meanMs,
            setupMs: c.setupMs,
          }),
          shard: this.shard,
        },
        { width, color, ascii: asciiTerminal(this.host.env) },
      ),
    );
    const commands = this.commands();
    this.next =
      toolErrors.length > 0
        ? null
        : !kindsWithKeys.api && !kindsWithKeys.step
          ? `nothing was measured: check use.baseURL and the projects of the test command, then run ${commands.check}`
          : missingFile
            ? `derive thresholds on the CI machines: ${commands.thresholds}`
            : `run the measurement: ${commands.test}`;
    return {
      schemaVersion: SCHEMA_VERSIONS.outcome,
      runId: this.runId,
      mode: 'check',
      exitCode: toolErrors.length > 0 ? 3 : 0,
      tests: { status: result.status },
      evaluation: { status: toolErrors.length > 0 ? 'error' : 'passed', gateEnabled: false },
      toolErrors: collapseIssues(toolErrors),
      paths: { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null },
    };
  }

  /** The words the run added to the test command, as for the next pass (09-REQ-32, 04-REQ-63). */
  private runArgs(): { script: boolean; tail: string[] } {
    const { scripts } = this.host.io.readPackageInfo(this.host.cwd);
    const shape = runShape({
      execPath: this.host.execPath,
      argv: this.host.argv,
      env: this.scriptEnv(scripts),
      scripts,
    });
    return { script: shape.script !== null, tail: shape.tail };
  }

  private scriptEnvCache: Readonly<Record<string, string | undefined>> | null = null;

  /**
   * The environment with npm_lifecycle_event of the script that started Playwright through
   * `npx` (04-REQ-63 point 2); the process table is read at most once per run.
   */
  private scriptEnv(
    scripts: Readonly<Record<string, string>> | null,
  ): Readonly<Record<string, string | undefined>> {
    this.scriptEnvCache ??= scriptEnv({
      env: this.host.env,
      scripts,
      pid: this.host.pid,
      processTable: this.host.processTable?.bind(this.host),
    });
    return this.scriptEnvCache;
  }

  /**
   * The test directory relative to INIT_CWD, the directory the package manager was called from
   * (e.g. the root of a monorepo), or null when it is the same or not below it: an INIT_CWD
   * inherited from an unrelated outer script must not send the user elsewhere (09-REQ-32, 09-D-20).
   */
  private calledFrom(): string | null {
    const { INIT_CWD: from } = this.host.env;
    if (from === undefined || from === '') return null;
    const io = this.host.io;
    const dir = io.relativeSlashPath(io.resolvePath(this.host.cwd, from), this.host.cwd);
    return dir === '.' || dir === '..' || dir.startsWith('../') || /^([A-Za-z]:)?\//u.test(dir)
      ? null
      : dir;
  }

  /**
   * Hint of CONFIG_BASEURL_EMPTY (03-REQ-21): the example script run with the package manager of
   * the project, as in the Next: hint (09-REQ-32).
   */
  private baseUrlHint(mode: PerfMode): string {
    const pm = packageManager({
      userAgent: this.host.env['npm_config_user_agent'] ?? null,
      lockFiles: this.host.io.readPackageInfo(this.configDir).lockFiles,
    });
    return `If baseURL comes from environment variables, run the tests through the script that sets them (e.g. PW_PERF_MODE=${mode} ${scriptCommand(pm, 'e2e:qa')}, see docs/dynamic-environments.md).`;
  }

  /** Commands of the project for each mode, for the Next: hint (09-REQ-32). */
  private commands(): Record<PerfMode, string> {
    const info = this.host.io.readPackageInfo(this.configDir);
    const env = this.scriptEnv(this.host.io.readPackageInfo(this.host.cwd).scripts);
    const ctx: CommandContext = {
      env: this.settings.config.run.env,
      lifecycleEvent: env['npm_lifecycle_event'] ?? null,
      lifecycleScript: env['npm_lifecycle_script'] ?? null,
      userAgent: env['npm_config_user_agent'] ?? null,
      lockFiles: info.lockFiles,
      scripts: info.scripts,
      platform: this.host.host.platform,
      run: this.runArgs(),
      directory: this.calledFrom(),
    };
    return {
      measure: suggestCommand('measure', ctx),
      test: suggestCommand('test', ctx),
      // The merge does not know the test command of the shard jobs (17-REQ-19).
      thresholds:
        this.merging === null ? suggestCommand('thresholds', ctx) : MERGE_THRESHOLDS_COMMAND,
      check: suggestCommand('check', ctx),
    };
  }

  /**
   * Writes report.html next to report.json (11-REQ-04). The page is rendered from the report as
   * written to JSON, so it is a function of report.json only (01-REQ-22). Returns the
   * HTML_RENDER_FAILED or HTML_WRITE_FAILED tool error (11, chapter 13), or null.
   */
  private async writeHtml(
    report: RunReport,
    path: string,
    paths: Outcome['paths'],
  ): Promise<Issue | null> {
    const render = this.options.renderHtml ?? renderHtmlReport;
    let page: string;
    try {
      page = render(JSON.parse(stringifyStable(report)) as RunReport);
    } catch (error) {
      return {
        code: 'HTML_RENDER_FAILED',
        message: `The HTML report could not be rendered: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        hint: 'This is a bug in the package; please report it with the message above. report.json is complete.',
      };
    }
    try {
      await this.host.io.writeTextAtomic(path, page);
      paths.reportHtml = path;
      return null;
    } catch (error) {
      return {
        code: 'HTML_WRITE_FAILED',
        message: `The HTML report could not be written to ${path}: ${error instanceof Error ? error.message : String(error)}`,
        hint: 'Check that report.dir is writable, then run again.',
      };
    }
  }

  /**
   * Derivation in thresholds mode (10, chapter 3): refusals and write errors are tool errors, so
   * nothing is written for an incomplete run (04-REQ-36); the copies in report.dir (10-REQ-24) and
   * the diff file failing are warnings. Returns the diffs and the absolute path of each thresholds
   * file.
   */
  private async deriveAndWrite(
    report: RunReport,
    loaded: LoadedThresholds,
    location: Parameters<ReporterHost['io']['thresholdsFilePaths']>[0],
    paths: Outcome['paths'],
    warnings: Issue[],
    toolErrors: Issue[],
  ): Promise<{ diffs: ThresholdsDiff[]; paths: string[] }> {
    const cfg = this.settings.config;
    const io = this.host.io;
    const derived = deriveThresholds(report, cfg, loaded, {
      env: cfg.run.env,
      prune: this.prune(warnings),
      toolVersion: this.settings.packageVersion,
      failedInLaterPasses: this.aggregator.failedInLaterPasses(),
    });
    if (!derived.ok) {
      toolErrors.push(...derived.issues);
      return { diffs: [], paths: [] };
    }
    warnings.push(...derived.value.warnings);
    const absolute = io.thresholdsFilePaths(location);
    const reportDir = this.reportDir();
    let writeFailed = false;
    for (const file of derived.value.files) {
      if (file.content === null || !file.changed) continue;
      try {
        await io.writeJsonStable(absolute[file.kind], file.content);
        paths.thresholds.push(absolute[file.kind]);
        this.written.push({
          name: loaded[file.kind].path,
          entries: Object.keys(file.content.entries).length,
        });
      } catch (error) {
        writeFailed = true;
        toolErrors.push({
          code: 'THRESHOLDS_WRITE_FAILED',
          message: `The thresholds file ${loaded[file.kind].path} could not be written: ${error instanceof Error ? error.message : String(error)}`,
          hint: 'Check that thresholds.dir is writable, then derive the thresholds again.',
        });
      }
    }
    const diffs = derived.value.files.map((file) =>
      diffThresholds(loaded[file.kind], file, report, cfg),
    );
    const filePaths = derived.value.files.map((file) => absolute[file.kind]);
    // No copies after a failed write (old files would look ready to commit) or in the wizard's
    // check, whose thresholds are temporary (10-REQ-24).
    if (!writeFailed && this.settings.mode.thresholdsDir === undefined) {
      const copies = io.thresholdsFilePaths({ ...location, configDir: reportDir, dir: '.' });
      for (const file of derived.value.files) {
        await this.copyThresholdsFile(absolute[file.kind], copies[file.kind], warnings);
      }
    }
    const diffPath = io.resolvePath(reportDir, 'thresholds-diff.md');
    try {
      await io.writeTextAtomic(
        diffPath,
        formatThresholdsDiffMarkdown(
          diffs,
          derived.value.files.map((file) => loaded[file.kind].path),
        ),
      );
      paths.thresholdsDiff = diffPath;
    } catch (error) {
      warnings.push({
        code: 'THRESHOLDS_DIFF_WRITE_FAILED',
        message: `The thresholds diff could not be written to ${diffPath}: ${error instanceof Error ? error.message : String(error)}`,
        hint: 'The thresholds files are written; check that report.dir is writable.',
      });
    }
    return { diffs, paths: filePaths };
  }

  /**
   * A byte-identical copy of a thresholds file in report.dir, for the CI artifact (10-REQ-24).
   * A missing file (a kind that was never written) has no copy; a failure is a warning.
   */
  private async copyThresholdsFile(from: string, to: string, warnings: Issue[]): Promise<void> {
    const io = this.host.io;
    try {
      const text = await io.readTextFile(from);
      if (text !== null) await io.writeTextAtomic(to, text);
    } catch (error) {
      warnings.push({
        code: 'THRESHOLDS_COPY_FAILED',
        message: `The thresholds file ${from} could not be copied to ${to}: ${error instanceof Error ? error.message : String(error)}`,
        hint: 'The thresholds file itself is written; commit it from thresholds.dir or check that report.dir is writable.',
      });
    }
  }

  /** The outcome when building the report failed: exit code 3 with the error (02-REQ-27). */
  private fallbackOutcome(result: FullResultLike): Outcome {
    return {
      schemaVersion: SCHEMA_VERSIONS.outcome,
      runId: this.runId,
      mode: this.mode,
      exitCode: 3,
      tests: { status: result.status },
      evaluation: {
        status: this.measureOnly ? 'none' : 'error',
        gateEnabled: this.mode === 'test',
      },
      toolErrors: this.toolErrors.map((issue) => ({ ...issue })),
      paths: { reportJson: null, reportHtml: null, thresholds: [], thresholdsDiff: null },
    };
  }

  /** Thresholds files written in this run, for the Next: hint (09-REQ-32). */
  private readonly written: WrittenFile[] = [];
  /** Text of the Next: hint, set by finish(). */
  private next: string | null = null;

  /** Whether entries not seen were removed in this run (04-REQ-35). */
  private pruned = false;

  /**
   * PW_PERF_PRUNE in the environment mode with a test filter in the arguments: the files are
   * written without removing entries, with RUN_PRUNE_SKIPPED (04-REQ-35).
   */
  private prune(warnings: Issue[]): boolean {
    if (this.settings.mode.prune !== true) return false;
    const filters = this.testFilterArgs();
    if (filters.length > 0) {
      warnings.push({
        code: 'RUN_PRUNE_SKIPPED',
        message: `PW_PERF_PRUNE was ignored: the run selects a subset of the tests (${filters.join(' ')}), so entries not seen were kept.`,
        hint: 'Prune in a run of all tests, without --grep, --project or file filters.',
      });
      return false;
    }
    this.pruned = true;
    return true;
  }

  /**
   * Test filters of the run (04-REQ-35): from the arguments, or in a merge a marker when a shard
   * had one (17-REQ-18); --shard is no filter.
   */
  private testFilterArgs(): string[] {
    if (this.merging !== null) {
      const filtered = this.merging.input.shards
        .filter((shard) => shard.testFilter)
        .map((shard) => `shard ${String(shard.shard.current)}`);
      return filtered.length === 0 ? [] : [`a test filter in ${filtered.join(', ')}`];
    }
    return testFilters(testArgsFromArgv(this.host.argv));
  }

  /** <report.dir>/outcome.json (02-REQ-27, 04-REQ-62). */
  private outcomePath(): string {
    const io = this.host.io;
    return io.resolvePath(this.reportDir(), 'outcome.json');
  }

  /** Last step of onEnd (02-REQ-27); returns the path written, or null. */
  private async writeOutcome(outcome: Outcome): Promise<string | null> {
    const file = this.outcomePath();
    try {
      await this.host.io.writeJsonStable(file, outcome);
      return file;
    } catch (error) {
      this.host.stderr.write(
        stderrIssue(outcomeWriteFailed(file, error), this.settings.packageVersion),
      );
      return null;
    }
  }
}

/**
 * CONFIG_FILE_NOT_PASSED (03-REQ-29): withPerf() without the package config, but a package config
 * file lies in the directory of the Playwright config.
 */
export function configFileNotPassedWarning(entries: readonly string[]): Issue | null {
  const names = new Set(entries);
  const file = CONFIG_FILE_EXTENSIONS.map((ext) => `${CONFIG_FILE_BASENAME}${ext}`).find((name) =>
    names.has(name),
  );
  if (file === undefined) return null;
  return {
    code: 'CONFIG_FILE_NOT_PASSED',
    message: `${file} is not passed to withPerf(), so the run uses the default settings.`,
    hint: 'Import it in the Playwright config and pass it as the second argument: withPerf(config, perfConfig).',
  };
}

/** `<thresholds>` of the Next: hint after a shard merge (17-REQ-19). */
export const MERGE_THRESHOLDS_COMMAND =
  'PW_PERF_MODE=thresholds in the shard jobs, then PW_PERF_MODE=merge npx pw-perf';

/**
 * CONFIG_BASEURL_EMPTY (03-REQ-21): a measured project whose use.baseURL is blank or has a host
 * label "undefined" or "null", the result of joining an unset variable. An unset baseURL is not
 * reported here (only by check, 04-REQ-50).
 */
function emptyBaseUrlWarning(
  conditions: RunReport['runConditions'],
  config: ConfigLike,
  hint: string,
): Issue | null {
  const names = conditions.projects.flatMap((p, i) => {
    if (p.role !== 'measured') return [];
    const baseURL = config.projects[i]?.use.baseURL;
    if (typeof baseURL !== 'string') return [];
    if (baseURL.trim() === '') return [p.name];
    let host: string;
    try {
      host = new URL(baseURL).hostname;
    } catch {
      return [];
    }
    return host.split('.').some((label) => label === 'undefined' || label === 'null')
      ? [p.name]
      : [];
  });
  if (names.length === 0) return null;
  return {
    code: 'CONFIG_BASEURL_EMPTY',
    message: `Measured ${names.length === 1 ? 'project' : 'projects'} ${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} an empty use.baseURL.`,
    hint,
  };
}

/** Distinct keys of due checks, api before step, then by key. */
function uniqueDue(checks: readonly DueCheck[]): DueCheck[] {
  const seen = new Set<string>();
  const out: DueCheck[] = [];
  for (const check of checks) {
    const id = `${check.kind}\u0000${check.key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(check);
  }
  return out.sort(compareKeys);
}

function compareKeys(a: DueCheck, b: DueCheck): number {
  if (a.kind !== b.kind) return a.kind === 'api' ? -1 : 1;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}
