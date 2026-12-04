// Config validation with CONFIG_* codes (03, chapters 8 and 9): schema problems mapped to codes
// with "did you mean" suggestions (03-REQ-12), regexes, and the checks between options that
// the schema cannot express (03-REQ-10).
import type { ConfigIssue } from '../types/common.ts';
import { packageConfig } from '../schema/config.ts';
import { isRecord, Sink } from '../schema/dsl.ts';
import type { Problem } from '../schema/dsl.ts';
import { DEFAULT_CONFIG } from './generated/defaults.ts';
import { isHostPattern, parseHostPattern } from '../normalize/host-patterns.ts';
import { STEP_DEFAULTS, STEP_OPTION_NAMES } from './steps.ts';
import { describeValue, editDistance, formatPath, pointerSegments, valueAt } from './paths.ts';
import type { Segment } from './paths.ts';

export type ConfigIssueCode =
  | 'CONFIG_UNKNOWN_OPTION'
  | 'CONFIG_INVALID_TYPE'
  | 'CONFIG_INVALID_VALUE'
  | 'CONFIG_INVALID_REGEX'
  | 'CONFIG_DUPLICATE_ORIGIN_LABEL'
  | 'CONFIG_RESOURCE_TYPE_LONG_LIVED'
  | 'CONFIG_INTERNAL_OPTION';

const SCHEMA_FILE = 'schemas/config.schema.json';
/** Hint for gate.warnOnly, removed with the trial mode (03-REQ-26, D-40). */
export const REMOVED_WARN_ONLY_HINT =
  "The trial mode was removed in 0.1.0-next.3; to keep a CI job green on a regression, set continue-on-error on the job (see docs/ci.md), or use gate.tolerance or gate.defaultThresholds: 'warn'.";

/** Hint for the options of the removed custom measurements (03-REQ-19, D-32). */
const REMOVED_CUSTOM_HINT =
  'custom measurements were removed in 0.1.0-next.3; use measure.steps and limit.step (test.step durations) instead.';
/** Last sentence of the hint of every option removed in 2.0 (03-REQ-32, 13-REQ-31). */
const SEE_REMOVED_20 = ' See docs/upgrading.md#removed-options-20.';
/** Hint for run.passes.test, removed in 2.0 (03-REQ-23, D-61). */
export const REMOVED_PASSES_TEST_HINT = `Removed in 2.0: the measurement run has 1 pass and up to 2 confirmation passes; set run.confirm: false to turn the confirmation passes off.${SEE_REMOVED_20}`;

const REMOVED_MARGIN_HINT = `Removed in 2.0: thresholds no longer add a fixed margin; the package learns the usual range of each key from the thresholds run. For fewer false alarms set thresholds.preset: 'loose', for smaller slowdowns 'strict'.${SEE_REMOVED_20}`;
const REMOVED_RULE_HINT = `Removed in 2.0: p95, p99, Apdex and the share of slow responses are shown in the report but no longer fail the run; only the median does (checks.time.median). checks.time.percentile.level still selects the percentile shown in the report.${SEE_REMOVED_20}`;
const REMOVED_MIN_SAMPLES_HINT = `Removed in 2.0: the median of every pass is checked from 1 sample and a slowdown must repeat in 3 passes; the minimum number of samples for errors is set by thresholds.preset.${SEE_REMOVED_20}`;
const REMOVED_HARD_LIMIT_HINT = `Removed in 2.0: a slowdown fails the run only when it repeats in 3 passes, without a hard limit. For an absolute limit of one key (e.g. an SLA) add maxMedian to its entry in the thresholds file.${SEE_REMOVED_20}`;

/**
 * Options removed in 2.0 with the old comparison method (03-REQ-32, D-63), with their hints. A
 * removed block (e.g. checks.time.p99) gives one issue on its own path.
 */
export const REMOVED_OPTIONS_20: ReadonlyMap<string, string> = new Map([
  ['checks.time.median.margin', REMOVED_MARGIN_HINT],
  ['checks.time.percentile.margin', REMOVED_MARGIN_HINT],
  ['checks.time.p99.margin', REMOVED_MARGIN_HINT],
  ['checks.slowShare.apdex.margin', REMOVED_MARGIN_HINT],
  ['checks.slowShare.wilson.margin', REMOVED_MARGIN_HINT],
  ['thresholds.smallSampleN', REMOVED_MARGIN_HINT],
  ['checks.time.percentile.enabled', REMOVED_RULE_HINT],
  ['checks.time.percentile.minSamples', REMOVED_RULE_HINT],
  ['checks.time.percentile.limit', REMOVED_RULE_HINT],
  ['checks.time.p99', REMOVED_RULE_HINT],
  ['checks.slowShare.apdex', REMOVED_RULE_HINT],
  ['checks.slowShare.wilson', REMOVED_RULE_HINT],
  ['checks.time.median.minSamples', REMOVED_MIN_SAMPLES_HINT],
  ['checks.errors.minSamples', REMOVED_MIN_SAMPLES_HINT],
  ['checks.nonSuccess.minSamples', REMOVED_MIN_SAMPLES_HINT],
  ['gate.hardLimitFactor', REMOVED_HARD_LIMIT_HINT],
  ['run.passes.test', REMOVED_PASSES_TEST_HINT],
]);
/** Hint for run.passes.thresholds below 3 (03-REQ-23, D-61). */
export const MIN_THRESHOLDS_PASSES_HINT =
  'Set at least 3 passes: the usual range of each key is learned from the differences between passes. Default: 5.';
const MAX_SUGGESTION_DISTANCE = 2;
/** Validation reports every problem (03-REQ-09); the cap only guards against huge inputs. */
const MAX_SCHEMA_PROBLEMS = 1000;

/** Option lists whose items are URL patterns (03, chapter 5). */
export const PATTERN_LISTS: readonly (readonly string[])[] = [
  ['measure', 'include'],
  ['measure', 'exclude'],
  ['measure', 'steps', 'include'],
  ['measure', 'steps', 'exclude'],
  ['keys', 'extraIdPatterns'],
];

/** Environment labels that equal a thresholds file name part (02-REQ-35, 03-REQ-22). */
export const RESERVED_ENV_LABELS: readonly string[] = ['steps', 'requests'];

export function reservedEnvIssue(segments: readonly Segment[], label: string): ConfigIssue {
  return issue(
    'CONFIG_INVALID_VALUE',
    segments,
    `the environment label ${JSON.stringify(label)} is reserved: it is a part of the thresholds file names (pw-perf-thresholds.${label}.json)`,
    `Use another environment label, e.g. "${label}-env".`,
  );
}

export function issue(
  code: ConfigIssueCode,
  segments: readonly Segment[],
  message: string,
  hint: string,
): ConfigIssue {
  const path = formatPath(segments);
  return { code, path, message: `${path === '' ? 'config' : path}: ${message}`, hint };
}

/** True for keys.operations[i].match (18-REQ-01). */
function isOperationMatch(segments: readonly Segment[]): boolean {
  return (
    segments.length === 4 &&
    segments[0] === 'keys' &&
    segments[1] === 'operations' &&
    typeof segments[2] === 'number' &&
    segments[3] === 'match'
  );
}

function isPatternItem(segments: readonly Segment[]): boolean {
  if (isOperationMatch(segments)) return true;
  return (
    typeof segments.at(-1) === 'number' &&
    PATTERN_LISTS.some(
      (list) =>
        segments.length === list.length + 1 && list.every((name, i) => segments[i] === name),
    )
  );
}

/** Known option names inside the object at `parent`. */
function knownOptions(parent: readonly Segment[]): string[] {
  if (isPatternItem(parent)) return ['regex', 'flags'];
  if (parent[0] === 'keys' && parent[1] === 'origins') return [];
  if (parent.length === 3 && parent[0] === 'keys' && parent[1] === 'operations') {
    return ['type', 'match'];
  }
  if (parent.length === 2 && parent[0] === 'measure' && parent[1] === 'steps') {
    return [...STEP_OPTION_NAMES];
  }
  const node = valueAt(DEFAULT_CONFIG, parent);
  const names = isRecord(node) ? Object.keys(node) : [];
  if (parent.length === 0) names.push('$schema');
  if (parent.length === 1 && parent[0] === 'keys') names.push('keyBuilder');
  return names;
}

/** Paths of every option with a default, depth first. */
function allOptionPaths(node: unknown, prefix: Segment[] = []): Segment[][] {
  if (!isRecord(node) || (prefix[0] === 'keys' && prefix[1] === 'origins')) return [];
  return Object.entries(node).flatMap(([name, value]) => [
    [...prefix, name],
    ...allOptionPaths(value, [...prefix, name]),
  ]);
}

/** The closest known option (03-REQ-12): a sibling within distance 2, else the same name elsewhere. */
export function suggestOption(parent: readonly Segment[], name: string): string | undefined {
  let best: { name: string; distance: number } | undefined;
  for (const candidate of knownOptions(parent)) {
    const distance = editDistance(name, candidate);
    if (distance <= MAX_SUGGESTION_DISTANCE && (best === undefined || distance < best.distance)) {
      best = { name: candidate, distance };
    }
  }
  if (best !== undefined) return formatPath([...parent, best.name]);
  const moved = allOptionPaths(DEFAULT_CONFIG).find((path) => path.at(-1) === name);
  return moved === undefined ? undefined : formatPath(moved);
}

/**
 * True for `custom` in a limit object of a rule (checks.<group>.<rule>.limit, checks.errors.limit)
 * or in checks.slowShare.t: options of the removed custom measurements (03-REQ-19).
 */
function isRemovedCustomOption(parent: readonly Segment[], name: string): boolean {
  if (name !== 'custom' || parent[0] !== 'checks') return false;
  if (parent.at(-1) === 'limit') return true;
  return parent.length === 3 && parent[1] === 'slowShare' && parent[2] === 't';
}

/** Hint with the expected format: the default value as an example, when there is one. */
function exampleHint(segments: readonly Segment[]): string {
  let example =
    segments[0] === 'measure' && segments[1] === 'steps' && segments.length > 2
      ? valueAt(STEP_DEFAULTS, segments.slice(2))
      : valueAt(DEFAULT_CONFIG, segments);
  if (example === undefined && typeof segments.at(-1) === 'number') {
    const list = valueAt(DEFAULT_CONFIG, segments.slice(0, -1));
    if (Array.isArray(list)) example = list[0];
  }
  const shown = example === undefined || isRecord(example) ? undefined : describeValue(example);
  const prefix = shown === undefined || shown.endsWith('…') ? '' : `Default: ${shown}. `;
  return `${prefix}${SCHEMA_FILE} in the package lists every option and its format.`;
}

function problemToIssue(problem: Problem, document: unknown): ConfigIssue {
  const segments = pointerSegments(problem.pointer, document);
  if (problem.kind === 'unknown' && problem.property !== undefined) {
    const option = [...segments, problem.property];
    if (isRemovedCustomOption(segments, problem.property)) {
      return issue('CONFIG_UNKNOWN_OPTION', option, 'unknown option', REMOVED_CUSTOM_HINT);
    }
    if (
      problem.property === 'keepQuotedValues' &&
      segments.length === 2 &&
      segments[0] === 'measure' &&
      segments[1] === 'steps'
    ) {
      return issue(
        'CONFIG_UNKNOWN_OPTION',
        option,
        'unknown option',
        'keepQuotedValues was renamed to redactQuotedValues with the opposite meaning: quoted values stay in step keys by default; set measure.steps.redactQuotedValues to true to replace them.',
      );
    }
    if (problem.property === 'repeat' && segments.length === 1 && segments[0] === 'run') {
      return issue(
        'CONFIG_UNKNOWN_OPTION',
        option,
        'unknown option',
        'Renamed to run.passes: the test command now runs once per pass (repeatEach is 1); e.g. run: { passes: { thresholds: 5 } }.',
      );
    }
    const removed = REMOVED_OPTIONS_20.get(formatPath(option));
    if (removed !== undefined) {
      // A removed block with only its margin set gets the hint of the margins (03-REQ-32).
      const value = valueAt(document, option);
      const marginOnly = isRecord(value) && Object.keys(value).join() === 'margin';
      const hint = marginOnly
        ? (REMOVED_OPTIONS_20.get(`${formatPath(option)}.margin`) ?? removed)
        : removed;
      return issue('CONFIG_UNKNOWN_OPTION', option, 'unknown option', hint);
    }
    if (problem.property === 'warnOnly' && segments.length === 1 && segments[0] === 'gate') {
      return issue('CONFIG_UNKNOWN_OPTION', option, 'unknown option', REMOVED_WARN_ONLY_HINT);
    }
    const suggestion = suggestOption(segments, problem.property);
    return issue(
      'CONFIG_UNKNOWN_OPTION',
      option,
      suggestion === undefined ? 'unknown option' : `unknown option. Did you mean "${suggestion}"?`,
      suggestion === undefined
        ? `Remove it or fix the name; ${SCHEMA_FILE} in the package lists every option.`
        : `Rename it to "${suggestion}".`,
    );
  }
  const got =
    problem.kind === 'name'
      ? JSON.stringify(problem.property)
      : describeValue(valueAt(document, segments));
  const thresholdsPasses =
    problem.kind !== 'type' &&
    segments.length === 3 &&
    segments[0] === 'run' &&
    segments[1] === 'passes' &&
    segments[2] === 'thresholds';
  return issue(
    problem.kind === 'type' ? 'CONFIG_INVALID_TYPE' : 'CONFIG_INVALID_VALUE',
    segments,
    `${problem.message}, got ${got}`,
    thresholdsPasses ? MIN_THRESHOLDS_PASSES_HINT : exampleHint(segments),
  );
}

/** Schema problems of the JSON form of the input, in the order of the input (03-REQ-09). */
export function schemaIssues(document: unknown): ConfigIssue[] {
  const sink = new Sink(MAX_SCHEMA_PROBLEMS);
  packageConfig.check(document, '', sink);
  return sink.problems.map((problem) => problemToIssue(problem, document));
}

/** CONFIG_INVALID_REGEX for every { regex, flags } pattern that does not compile. */
export function regexIssues(document: unknown): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  // keys.operations[i].match (18-REQ-01) is checked like the items of the pattern lists.
  const operations = valueAt(document, ['keys', 'operations']);
  const patterns: [Segment[], unknown][] = [
    ...PATTERN_LISTS.flatMap((path): [Segment[], unknown][] => {
      const list = valueAt(document, path);
      return Array.isArray(list)
        ? list.map((item: unknown, index): [Segment[], unknown] => [[...path, index], item])
        : [];
    }),
    ...(Array.isArray(operations)
      ? operations.map((entry: unknown, index): [Segment[], unknown] => [
          ['keys', 'operations', index, 'match'],
          isRecord(entry) ? entry.match : undefined,
        ])
      : []),
  ];
  for (const [segments, item] of patterns) {
    if (!isRecord(item) || typeof item.regex !== 'string') continue;
    const flags = typeof item.flags === 'string' ? item.flags : '';
    try {
      new RegExp(item.regex, flags);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      issues.push(
        issue(
          'CONFIG_INVALID_REGEX',
          segments,
          `regular expression does not compile (${reason})`,
          'Fix the expression; it uses JavaScript RegExp syntax, e.g. { "regex": "^/api/v[0-9]+/", "flags": "i" }.',
        ),
      );
    }
  }
  // run.grep is the source of a RegExp (03-REQ-25).
  const grep = valueAt(document, ['run', 'grep']);
  if (typeof grep === 'string' && grep !== '') {
    try {
      new RegExp(grep, 'i');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      issues.push(
        issue(
          'CONFIG_INVALID_REGEX',
          ['run', 'grep'],
          `regular expression does not compile (${reason})`,
          "Fix the expression; it uses JavaScript RegExp syntax, e.g. '@perf' or '@perf|@smoke'.",
        ),
      );
    }
  }
  return issues;
}

const numberAt = (config: unknown, segments: readonly Segment[]): number | undefined => {
  const value = valueAt(config, segments);
  return typeof value === 'number' ? value : undefined;
};

/** Rules counted by "at least one rule enabled" (03-REQ-10, D-40; nonSuccess is not). */
const RULES: readonly (readonly string[])[] = [
  ['checks', 'time', 'median'],
  ['checks', 'errors'],
];
const KINDS = ['api', 'step'] as const;
const MIN_PERCENTILE = 50;

function percentileLevel(name: unknown): number | undefined {
  if (typeof name !== 'string' || !/^p\d+(?:\.\d)?$/u.test(name)) return undefined;
  return Number(name.slice(1));
}

export interface RelationalResult {
  errors: ConfigIssue[];
  warnings: ConfigIssue[];
}

/**
 * Checks between options on the merged config (03-REQ-10). `isSet` tells whether the user set
 * a path; an issue about two options names the one the user set.
 */
export function relationalIssues(
  config: unknown,
  isSet: (segments: readonly Segment[]) => boolean,
): RelationalResult {
  const errors: ConfigIssue[] = [];
  const warnings: ConfigIssue[] = [];
  /**
   * Requires the value at `low` to be <= the value at `high`. The issue is about the option
   * the user set; when both or neither are set, about `high`.
   */
  const ordered = (low: Segment[], high: Segment[], hint: string): void => {
    const a = numberAt(config, low);
    const b = numberAt(config, high);
    if (a === undefined || b === undefined || a <= b) return;
    const onLow = isSet(low) && !isSet(high);
    errors.push(
      onLow
        ? issue(
            'CONFIG_INVALID_VALUE',
            low,
            `must be <= ${formatPath(high)} (${b}), got ${a}`,
            hint,
          )
        : issue(
            'CONFIG_INVALID_VALUE',
            high,
            `must be >= ${formatPath(low)} (${a}), got ${b}`,
            hint,
          ),
    );
  };

  // Bounds of T.
  const boundsHint = 'Set the lower bound at most equal to the upper bound.';
  for (const kind of KINDS) {
    const t: Segment[] = ['checks', 'slowShare', 't', kind];
    ordered([...t, 'min'], [...t, 'max'], boundsHint);
  }

  // Percentile level at least p50: a lower one says nothing about the tail.
  const levelPath = ['checks', 'time', 'percentile', 'level'];
  const level = percentileLevel(valueAt(config, levelPath));
  if (level !== undefined && level < MIN_PERCENTILE) {
    errors.push(
      issue(
        'CONFIG_INVALID_VALUE',
        levelPath,
        `must be at least "p50", got ${describeValue(valueAt(config, levelPath))}`,
        'A percentile below the median says nothing about the slow responses, and the report shows the median anyway; use a level like "p90" or "p95".',
      ),
    );
  }

  // At least one rule enabled (D-40: without an exception).
  const enabled = RULES.some((rule) => valueAt(config, [...rule, 'enabled']) !== false);
  if (!enabled) {
    errors.push(
      issue(
        'CONFIG_INVALID_VALUE',
        ['checks'],
        'every rule is disabled, so nothing would be checked',
        'Enable at least one rule in checks.',
      ),
    );
  }

  // At least one kind of measurement on (03-REQ-28, D-46).
  const steps = valueAt(config, ['measure', 'steps']);
  const stepsOff = steps === false || (isRecord(steps) && steps['enabled'] === false);
  if (valueAt(config, ['measure', 'api']) === false && stepsOff) {
    errors.push(
      issue(
        'CONFIG_INVALID_VALUE',
        ['measure'],
        'measure.api and measure.steps are both off, so nothing would be measured',
        'Turn on at least one of them: measure.api (backend requests) or measure.steps (test.step durations).',
      ),
    );
  }

  // Environment labels that collide with thresholds file names (03-REQ-22).
  const env = valueAt(config, ['run', 'env']);
  if (typeof env === 'string' && RESERVED_ENV_LABELS.includes(env)) {
    errors.push(reservedEnvIssue(['run', 'env'], env));
  }

  // Host patterns in keys.origins (03-REQ-20).
  const originMap = valueAt(config, ['keys', 'origins']);
  if (isRecord(originMap)) {
    const seen = new Map<string, string>();
    for (const [key, label] of Object.entries(originMap)) {
      if (!isHostPattern(key) || typeof label !== 'string') continue;
      const parsed = parseHostPattern(key, label);
      if (typeof parsed === 'string') {
        errors.push(
          issue(
            'CONFIG_INVALID_VALUE',
            ['keys', 'origins', key],
            parsed,
            'Write a host pattern like "https://*.ci.example.com": one "*" inside a host label, a top-level domain without "*" (docs/dynamic-environments.md).',
          ),
        );
        continue;
      }
      const other = seen.get(parsed.canonical);
      if (other !== undefined) {
        errors.push(
          issue(
            'CONFIG_INVALID_VALUE',
            ['keys', 'origins', key],
            `the host pattern is the same as ${JSON.stringify(other)} after canonicalization (${parsed.canonical})`,
            'Keep one of the two patterns.',
          ),
        );
      } else {
        seen.set(parsed.canonical, key);
      }
    }
  }

  // Origins that share a label (their keys merge, 07).
  const origins = valueAt(config, ['keys', 'origins']);
  if (isRecord(origins)) {
    const byLabel = new Map<string, string[]>();
    for (const [origin, label] of Object.entries(origins)) {
      // A pattern and exact entries may share a label on purpose (03-REQ-20).
      if (typeof label !== 'string' || isHostPattern(origin)) continue;
      byLabel.set(label, [...(byLabel.get(label) ?? []), origin]);
    }
    for (const [label, list] of byLabel) {
      if (list.length < 2) continue;
      warnings.push(
        issue(
          'CONFIG_DUPLICATE_ORIGIN_LABEL',
          ['keys', 'origins'],
          `${list.map((o) => JSON.stringify(o)).join(', ')} share the label ${JSON.stringify(label)}, so their endpoint keys are merged`,
          'Give each origin its own label unless merging their keys is intended.',
        ),
      );
    }
  }

  // eventsource requests usually stay open and become PENDING samples (05).
  const resourceTypes = valueAt(config, ['measure', 'resourceTypes']);
  if (Array.isArray(resourceTypes) && resourceTypes.includes('eventsource')) {
    warnings.push(
      issue(
        'CONFIG_RESOURCE_TYPE_LONG_LIVED',
        ['measure', 'resourceTypes'],
        'includes "eventsource"; server-sent event connections usually stay open and are recorded as PENDING samples',
        'Remove "eventsource" unless its requests finish within the test.',
      ),
    );
  }

  return { errors, warnings };
}
