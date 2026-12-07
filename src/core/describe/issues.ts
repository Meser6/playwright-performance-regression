// Code catalog (09 chapter 12.2, 09-REQ-63): every code of the package with its warning group,
// the source of issueGroup (09-REQ-59), docsUrl (09-REQ-61) and the sections of
// docs/troubleshooting.md (13-REQ-33). The test compares it with the copy in spec-ids.json.
import { REPOSITORY_URL } from '../types/index.ts';
import type { Issue, RunReport } from '../types/index.ts';

/** Warning group (09-REQ-59); `conditional` depends on the report, null: no group. */
export type CatalogGroup = 'action' | 'info' | 'conditional' | null;
export type IssueGroup = 'action' | 'info';

const words = (text: string): string[] => text.split(/\s+/u).filter((w) => w !== '');
const ACTION = `
ATTACHMENT_DUPLICATE COLLECTOR_LONG_POLLING COLLECTOR_OPERATION_UNKNOWN
COLLECTOR_REQUEST_CONTEXT_NOT_TRACKED COLLECTOR_RESPONSES_MOCKED
CONFIG_BASEURL_EMPTY CONFIG_CHANGED_IN_PROCESS CONFIG_DUPLICATE_ORIGIN_LABEL
CONFIG_FILE_NOT_PASSED CONFIG_RESOURCE_TYPE_LONG_LIVED EVAL_CONFIRMATION_INCOMPLETE EVAL_NO_SAMPLES
EVAL_STEP_OUTSIDE_REQUESTS
MERGE_SHARDS_DIFFERENT_COMMIT NORMALIZE_HIGH_CARDINALITY NORMALIZE_KEY_BUILDER_INVALID
NORMALIZE_KEY_BUILDER_THREW NORMALIZE_TOO_MANY_KEYS NOT_WRAPPED_WITH_PERF
REPORT_SUMMARY_WRITE_FAILED RUN_BROWSER_TESTS_PARALLEL RUN_CONDITIONS_CHANGED RUN_PASS_FAILED
RUN_PASS_INTERRUPTED RUN_PASS_NOT_MEASURED RUN_PASS_SPAWN_FAILED RUN_PROJECT_NO_REQUESTS
RUN_REPORT_DIR_NOT_CLEANED RUN_UNSUPPORTED_FLAG STATS_MULTIPLE_BROWSERS STEPS_HIGH_CARDINALITY
STEPS_SECRET_REDACTED STEPS_TOO_MANY_KEYS TESTS_FAILED_IN_CONFIRMATION TESTS_NOT_INSTRUMENTED
TESTS_NOT_RUN
THRESHOLDS_COPY_FAILED THRESHOLDS_DIFF_WRITE_FAILED THRESHOLDS_ENTRY_NOT_TIMED
THRESHOLDS_ENV_MISMATCH THRESHOLDS_FILE_EMPTY THRESHOLDS_FILE_MISSING THRESHOLDS_FILE_OUTDATED
THRESHOLDS_KEYS_ON_DEFAULTS THRESHOLDS_LOOSENED_MUCH THRESHOLDS_LOW_SENSITIVITY
THRESHOLDS_MANUAL_FILE THRESHOLDS_METHOD_OUTDATED THRESHOLDS_MULTIMODAL THRESHOLDS_MUTE_EXPIRED
THRESHOLDS_MUTE_EXPIRING THRESHOLDS_SOURCE_MISMATCH THRESHOLDS_SOURCE_TESTS_FAILED
THRESHOLDS_SOURCE_TEST_MODE`;
const INFO = `
COLLECTOR_CONTEXT_AUTO_TRACKED COLLECTOR_LISTENER_ERROR COLLECTOR_REQUESTS_PENDING
COLLECTOR_SAMPLE_LIMIT_REACHED COLLECTOR_TIMING_FAILED CONFIG_INTERNAL_OPTION CONFIG_SLOW_MO
EVAL_CONFIRMATION_OFF EVAL_NOT_CONFIRMED MERGE_ENV_IGNORED MERGE_SHARDS_DIFFERENT_HOSTS
NORMALIZE_KEY_TRUNCATED NORMALIZE_UNSUPPORTED_URL RUN_PRUNE_SKIPPED
STATS_COLD_SLOW
STATS_SAMPLES_OUTSIDE_MEASURED_PROJECTS STATS_SAMPLES_WITHOUT_BROWSER_TIMING TESTS_FAILED
THRESHOLDS_ENTRIES_NOT_EVALUATED THRESHOLDS_KIND_SKIPPED THRESHOLDS_MUTED
THRESHOLDS_UNSEEN_ENTRIES THRESHOLDS_WORKLOAD_SHIFT`;
const CONDITIONAL = 'EVAL_ENVIRONMENT_SLOW EVAL_WORKERS_DIFFER RUN_NO_BROWSER_TESTS';
// Errors, warnings printed outside the summary, removed and withdrawn codes. A code that is an
// error or a warning by the situation (TESTS_NOT_RUN, 09-REQ-71) has the group of its warning.
const NO_GROUP = `
CHECK_RANDOM_HOST CLI_INTERNAL_ERROR CLI_UNKNOWN_COMMAND COLLECTOR_ATTACH_FAILED
CONFIG_INVALID_REGEX CONFIG_INVALID_TYPE CONFIG_INVALID_VALUE CONFIG_NO_MEASURED_PROJECT
CONFIG_PERCENTILE_IS_P99 CONFIG_UNKNOWN_OPTION
EVAL_PERCENTILE_MISMATCH HTML_RENDER_FAILED HTML_WRITE_FAILED INIT_MANUAL_STEP
INIT_NO_PLAYWRIGHT_CONFIG INIT_NO_TAGGED_TESTS INIT_PLAYWRIGHT_TOO_OLD INIT_TEST_OBJECT_MANUAL
INIT_WRITE_FAILED MERGE_INTERNAL_ERROR MERGE_NO_SHARD_FILES MERGE_SHARD_DUPLICATE
MERGE_SHARD_INVALID MERGE_SHARD_MISMATCH MERGE_SHARD_MISSING MERGE_WRONG_DIRECTORY
MODE_INVALID_VALUE OUTCOME_WRITE_FAILED REPORTER_INTERNAL_ERROR REPORT_JUNIT_WRITE_FAILED
REPORT_WRITE_FAILED RUN_INCOMPLETE
RUN_REPORTER_FLAG RUN_SHARDED RUN_WORKERS_FLAG SCHEMA_INVALID_JSON SCHEMA_VALIDATION_FAILED
SCHEMA_VERSION_MISMATCH SCHEMA_VERSION_MISSING SCHEMA_VERSION_TOO_NEW SHARD_WRITE_FAILED
TESTS_FAILED_TOO_MANY THRESHOLDS_EMPTY_REPORT THRESHOLDS_KIND_MISMATCH
THRESHOLDS_NOTHING_TO_DERIVE THRESHOLDS_SOURCE_INCOMPLETE THRESHOLDS_WRITE_FAILED`;

/** Code → group of 09 chapter 12.2 (09-AC-65). */
export const ISSUE_CATALOG: ReadonlyMap<string, CatalogGroup> = new Map<string, CatalogGroup>([
  ...words(ACTION).map((code): [string, CatalogGroup] => [code, 'action']),
  ...words(INFO).map((code): [string, CatalogGroup] => [code, 'info']),
  ...words(CONDITIONAL).map((code): [string, CatalogGroup] => [code, 'conditional']),
  ...words(NO_GROUP).map((code): [string, CatalogGroup] => [code, null]),
]);

/** Start of the RUN_NO_BROWSER_TESTS variant that requires action (09-REQ-67, 09-D-56). */
export const NO_BROWSER_TESTS_ACTION =
  'No measured test opened a browser, yet this run used 1 worker';

/** The report fields issueGroup reads. */
export type GroupContext = Pick<RunReport, 'warnings' | 'thresholdFiles'> & {
  evaluation: Pick<RunReport['evaluation'], 'environment'>;
};

/**
 * Group of a warning (09-REQ-59): from ISSUE_CATALOG; EVAL_ENVIRONMENT_SLOW is information when
 * EVAL_WORKERS_DIFFER explains it or every slow kind has a 1.x file, EVAL_WORKERS_DIFFER when the
 * api file is from 1.x (09-REQ-45, 09-REQ-55), RUN_NO_BROWSER_TESTS from its message variant
 * (09-REQ-67, 09-D-56); a code outside the catalog requires action.
 */
export function issueGroup(
  issue: Pick<Issue, 'code'> & { message?: string },
  report: GroupContext,
): IssueGroup {
  const group = ISSUE_CATALOG.get(issue.code);
  if (group === 'info') return 'info';
  if (group !== 'conditional') return 'action';
  if (issue.code === 'RUN_NO_BROWSER_TESTS') {
    return issue.message?.startsWith(NO_BROWSER_TESTS_ACTION) === true ? 'action' : 'info';
  }
  const legacy = (kind: string): boolean =>
    report.thresholdFiles.some((f) => f.kind === kind && f.legacy !== null);
  if (issue.code === 'EVAL_WORKERS_DIFFER') return legacy('api') ? 'info' : 'action';
  if (report.warnings.some((w) => w.code === 'EVAL_WORKERS_DIFFER')) return 'info';
  const slow = report.evaluation.environment.filter((e) => e.slow);
  return slow.length > 0 && slow.every((e) => legacy(e.kind)) ? 'info' : 'action';
}

/** Warnings (or tool errors) with the same code and hint as one entry (09-REQ-60). */
export interface IssueEntry {
  code: string;
  hint?: string;
  /** Sum of the counts, 1 per entry without one. */
  count: number;
  /** The message of the first entry in report order. */
  message: string;
  /** Every message, for the HTML report. */
  messages: string[];
  /** All messages are the same: "CODE ×3: message" without "e.g.". */
  same: boolean;
}

export function groupIssues(issues: readonly Issue[]): IssueEntry[] {
  const entries = new Map<string, IssueEntry>();
  for (const issue of issues) {
    const id = `${issue.code}\u0000${issue.hint ?? ''}`;
    const entry = entries.get(id);
    const n = issue.count ?? 1;
    if (entry === undefined) {
      entries.set(id, {
        code: issue.code,
        ...(issue.hint === undefined ? {} : { hint: issue.hint }),
        count: n,
        message: issue.message,
        messages: [issue.message],
        same: true,
      });
    } else {
      entry.count += n;
      entry.messages.push(issue.message);
      entry.same &&= issue.message === entry.message;
    }
  }
  return [...entries.values()];
}

/** "CODE ×10, e.g.: message", "CODE ×3: message" or "CODE: message" (09-REQ-60). */
export function entryHead(entry: IssueEntry): string {
  if (entry.count <= 1) return `${entry.code}: ${entry.message}`;
  return `${entry.code} ×${String(entry.count)}${entry.same ? '' : ', e.g.'}: ${entry.message}`;
}

/** Entries of one group: THRESHOLDS_METHOD_OUTDATED first, then report order (09-REQ-59). */
export function groupedWarnings(report: GroupContext): Record<IssueGroup, IssueEntry[]> {
  const result: Record<IssueGroup, IssueEntry[]> = { action: [], info: [] };
  for (const entry of groupIssues(report.warnings)) {
    result[issueGroup(entry, report)].push(entry);
  }
  result.action.sort(
    (a, b) =>
      Number(b.code === 'THRESHOLDS_METHOD_OUTDATED') -
      Number(a.code === 'THRESHOLDS_METHOD_OUTDATED'),
  );
  return result;
}

/** A release version: the tag `v<version>` of the docs links exists only for these. */
export const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/**
 * `<repository>/blob/v<version>/docs/troubleshooting.md#<code in lower case>` (09-REQ-61); null for
 * a code outside ISSUE_CATALOG or a version that is not semver.
 */
export function docsUrl(code: string, toolVersion: string): string | null {
  if (!ISSUE_CATALOG.has(code) || !SEMVER.test(toolVersion)) return null;
  return `${REPOSITORY_URL}/blob/v${toolVersion}/docs/troubleshooting.md#${code.toLowerCase()}`;
}
