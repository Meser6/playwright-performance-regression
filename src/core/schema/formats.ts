// Validators for the file formats: schemas/samples, run-report, thresholds and outcome. Each
// mirrors its JSON Schema (01-REQ-36); `schemaVersion` is handled by parse.ts before these run.
import {
  anyObject,
  arr,
  bool,
  child,
  isRecord,
  constant,
  enumOf,
  int,
  nul,
  nullable,
  num,
  obj,
  oneOf,
  record,
  str,
} from './dsl.ts';
import type { Schema, Sink } from './dsl.ts';
import {
  count,
  envLabelOrNull,
  epochMs,
  evaluationStatus,
  fingerprint,
  hostFingerprint,
  isoDate,
  issue,
  key,
  kind,
  mode,
  ms,
  msLimit,
  msOrNull,
  percentileName,
  ratio,
  runId,
  testsStatus,
  timestamp,
  tool,
} from './common.ts';
import { derivationSettings, packageConfig } from './config.ts';

const nonEmpty = str({ minLength: 1 });
const nonEmptyOrNull = nullable(nonEmpty);

/** Checks `schema` on each listed property that is present (JSON Schema `properties`). */
function present(
  value: Record<string, unknown>,
  pointer: string,
  sink: Sink,
  properties: Record<string, Schema>,
): void {
  for (const [name, schema] of Object.entries(properties)) {
    if (Object.hasOwn(value, name)) schema.check(value[name], `${pointer}/${name}`, sink);
  }
}

// ---- samples.schema.json --------------------------------------------------------------------

const noTiming = {
  duration: nul,
  requestStart: nul,
  ttfb: nul,
  timeSource: constant('browser'),
  fromServiceWorker: constant(false),
};

/** Operation names of keys.operations (18-REQ-09); never the request body. */
const operation = nullable(
  arr(
    str({
      pattern: /^[A-Za-z0-9_.-]{1,100}$/u,
      format: 'an operation name of letters, digits, "_", "." and "-" (at most 100)',
    }),
    { minItems: 1 },
  ),
);

const requestSample = obj(
  {
    method: str({ pattern: /^[A-Z]+$/u }),
    url: nonEmpty,
    resourceType: nonEmpty,
    status: oneOf(int({ minimum: 100, maximum: 599 }), constant('FAILED'), constant('PENDING')),
    failureText: nonEmpty,
    startTime: epochMs,
    duration: msOrNull,
    requestStart: msOrNull,
    ttfb: msOrNull,
    timeSource: enumOf(['browser', 'node']),
    fromServiceWorker: bool,
    operation,
  },
  {
    required: [
      'method',
      'url',
      'resourceType',
      'status',
      'startTime',
      'duration',
      'requestStart',
      'ttfb',
      'timeSource',
      'fromServiceWorker',
    ],
    refine(value, pointer, sink) {
      // A missing status makes the schema's `if` true; the sample is invalid anyway (required).
      const status = Object.hasOwn(value, 'status') ? value.status : 'FAILED';
      if (status === 'FAILED' && !Object.hasOwn(value, 'failureText')) {
        sink.add(pointer, "must have required property 'failureText' when status is FAILED");
      }
      if (status !== 'FAILED' && Object.hasOwn(value, 'failureText')) {
        sink.add(`${pointer}/failureText`, 'must NOT be present unless status is FAILED');
      }
      if (status === 'FAILED' || status === 'PENDING' || !Object.hasOwn(value, 'status')) {
        present(value, pointer, sink, noTiming);
      }
    },
  },
);

const apiRequestSample = obj(
  {
    method: str({ pattern: /^[A-Z]+$/u }),
    url: nonEmpty,
    status: oneOf(int({ minimum: 100, maximum: 599 }), constant('FAILED'), constant('PENDING')),
    failureText: nonEmpty,
    startTime: epochMs,
    duration: msOrNull,
    source: enumOf(['request', 'context', 'tracked']),
    operation,
  },
  {
    required: ['method', 'url', 'status', 'startTime', 'duration', 'source'],
    refine(value, pointer, sink) {
      const status = Object.hasOwn(value, 'status') ? value.status : 'FAILED';
      if (status === 'FAILED' && !Object.hasOwn(value, 'failureText')) {
        sink.add(pointer, "must have required property 'failureText' when status is FAILED");
      }
      if (status !== 'FAILED' && Object.hasOwn(value, 'failureText')) {
        sink.add(`${pointer}/failureText`, 'must NOT be present unless status is FAILED');
      }
      if (status === 'FAILED' || status === 'PENDING' || !Object.hasOwn(value, 'status')) {
        present(value, pointer, sink, { duration: nul });
      }
    },
  },
);

export const sampleBatch = obj(
  {
    schemaVersion: constant(4),
    collector: obj(
      {
        name: str({ pattern: /^[a-z0-9-]+$/u }),
        version: nonEmpty,
        browserName: nonEmptyOrNull,
      },
      { required: ['name', 'version', 'browserName'] },
    ),
    requests: arr(requestSample),
    apiRequests: arr(apiRequestSample),
    diagnostics: arr(issue),
  },
  { required: ['schemaVersion', 'collector', 'requests', 'apiRequests', 'diagnostics'] },
);

// ---- thresholds-v3.schema.json: files of 1.x, read only (02-REQ-47) -------------------------

const LIMIT_FIELDS = ['t', 'median', 'percentile', 'p99', 'minApdex', 'maxWilson', 'maxErrorRate'];
/** Limit fields of an entry, with the optional maxNonSuccessRate of 1.1.0 (10-REQ-25). */
const ENTRY_LIMIT_FIELDS = [...LIMIT_FIELDS, 'maxNonSuccessRate'];

const thresholdsEntryV3 = obj(
  {
    t: nullable(msLimit),
    median: msLimit,
    percentile: msLimit,
    p99: msLimit,
    minApdex: nullable(ratio),
    maxWilson: nullable(ratio),
    maxErrorRate: ratio,
    maxNonSuccessRate: ratio,
    source: obj(
      { count, successCount: count, passes: int({ minimum: 1 }), share: ratio },
      { required: ['count', 'successCount', 'passes', 'share'] },
    ),
    locked: constant(true),
    note: str({ minLength: 1, maxLength: 500 }),
    gate: constant('warn'),
    until: isoDate,
  },
  {
    refine(value, pointer, sink) {
      if (![...ENTRY_LIMIT_FIELDS, 'gate'].some((name) => Object.hasOwn(value, name))) {
        sink.add(pointer, 'must have at least one limit or gate');
      }
      if (Object.hasOwn(value, 'gate')) {
        for (const name of ['note', 'until']) {
          if (!Object.hasOwn(value, name)) {
            sink.add(pointer, `must have property '${name}' when property 'gate' is present`);
          }
        }
      }
      if (Object.hasOwn(value, 'until') && !Object.hasOwn(value, 'gate')) {
        sink.add(pointer, "must have property 'gate' when property 'until' is present");
      }
    },
  },
);

const thresholdsGeneratedV3 = obj(
  {
    tool,
    env: envLabelOrNull,
    sourceRunId: runId,
    sourceRunStartedAt: timestamp,
    sourceSampleCount: count,
    evaluatedPercentile: percentileName,
    derivation: derivationSettings,
    browsers: arr(nonEmpty, { uniqueItems: true }),
    playwrightVersion: nonEmpty,
    host: hostFingerprint,
    normalization: fingerprint,
    coldSamples: int({ minimum: 0, maximum: 5 }),
    sourcePasses: int({ minimum: 1 }),
  },
  {
    required: [
      'tool',
      'env',
      'sourceRunId',
      'sourceRunStartedAt',
      'sourceSampleCount',
      'evaluatedPercentile',
      'derivation',
      'browsers',
      'playwrightVersion',
      'host',
      'normalization',
    ],
  },
);

export const thresholdsFileV3 = obj(
  {
    schemaVersion: constant(3),
    kind,
    generated: oneOf(thresholdsGeneratedV3, nul),
    entries: record(key, thresholdsEntryV3),
  },
  { required: ['schemaVersion', 'kind', 'generated', 'entries'] },
);

// ---- thresholds.schema.json (version 4, 02-REQ-45) ------------------------------------------

/** Fields of which a version 4 entry must have at least one (anyOf of the schema). */
// locked: an entry of 1.x with only limits 2.0.0 no longer checks (10-REQ-31, 02-REQ-45).
const ENTRY_FIELDS_V4 = [
  'baseline',
  'maxMedian',
  'maxErrorRate',
  'maxNonSuccessRate',
  'gate',
  'locked',
];

/** gate requires note and until; until requires gate (dependentRequired, 02-REQ-29). */
function checkMuting(value: Record<string, unknown>, pointer: string, sink: Sink): void {
  if (Object.hasOwn(value, 'gate')) {
    for (const name of ['note', 'until']) {
      if (!Object.hasOwn(value, name)) {
        sink.add(pointer, `must have property '${name}' when property 'gate' is present`);
      }
    }
  }
  if (Object.hasOwn(value, 'until') && !Object.hasOwn(value, 'gate')) {
    sink.add(pointer, "must have property 'gate' when property 'until' is present");
  }
}

const measuredBaseline = obj(
  {
    center: ms,
    passMedians: arr(ms, { minItems: 1, maxItems: 20 }),
    seenInPasses: int({ minimum: 1 }),
    samples: int({ minimum: 1 }),
    class: enumOf(['frequent', 'rare']),
    spread: oneOf(num({ minimum: 0 }), nul),
  },
  { required: ['center', 'passMedians', 'seenInPasses', 'samples', 'class', 'spread'] },
);

/** Approximate baseline from a 1.x median limit (02-REQ-45, D-62). */
const approximateBaseline = obj(
  {
    approximate: constant(true),
    center: ms,
    legacyMedian: num({ exclusiveMinimum: 0 }),
  },
  { required: ['approximate', 'center', 'legacyMedian'] },
);

const baseline = oneOf(measuredBaseline, approximateBaseline);

const thresholdsEntry = obj(
  {
    baseline,
    maxMedian: num({ exclusiveMinimum: 0 }),
    maxErrorRate: ratio,
    maxNonSuccessRate: ratio,
    source: obj(
      {
        count,
        successCount: count,
        passes: int({ minimum: 1 }),
        share: ratio,
        workers: int({ minimum: 1 }),
      },
      { required: ['count', 'successCount', 'passes', 'share'] },
    ),
    locked: constant(true),
    note: str({ minLength: 1, maxLength: 500 }),
    gate: constant('warn'),
    until: isoDate,
  },
  {
    refine(value, pointer, sink) {
      if (!ENTRY_FIELDS_V4.some((name) => Object.hasOwn(value, name))) {
        sink.add(pointer, 'must have at least one of baseline, a limit, gate or locked');
      }
      checkMuting(value, pointer, sink);
    },
  },
);

const rateMargin = obj(
  {
    factor: num({ minimum: 0, maximum: 10 }),
    add: num({ minimum: 0, maximum: 1 }),
    min: num({ minimum: 0, maximum: 1 }),
  },
  { required: ['factor', 'add', 'min'] },
);

const thresholdsGenerated = obj(
  {
    tool,
    env: envLabelOrNull,
    sourceRunId: runId,
    sourceRunStartedAt: timestamp,
    sourceSampleCount: count,
    derivation: obj(
      {
        preset: enumOf(['strict', 'normal', 'loose']),
        frequentMinSamplesPerPass: int({ minimum: 1 }),
        fallbackSpread: num({ minimum: 0 }),
        margins: obj({ errors: rateMargin, nonSuccess: rateMargin }, { required: ['errors'] }),
      },
      { required: ['preset', 'frequentMinSamplesPerPass', 'fallbackSpread', 'margins'] },
    ),
    browsers: arr(nonEmpty, { uniqueItems: true }),
    playwrightVersion: nonEmpty,
    host: hostFingerprint,
    normalization: fingerprint,
    coldSamples: int({ minimum: 0, maximum: 5 }),
    sourcePasses: int({ minimum: 1 }),
    workers: int({ minimum: 1 }),
    shards: int({ minimum: 1 }),
  },
  {
    required: [
      'tool',
      'env',
      'sourceRunId',
      'sourceRunStartedAt',
      'sourceSampleCount',
      'derivation',
      'browsers',
      'playwrightVersion',
      'host',
      'normalization',
      'workers',
      'shards',
    ],
  },
);

const classSpread = obj(
  { value: num({ minimum: 0 }), keys: count },
  { required: ['value', 'keys'] },
);

export const thresholdsFile = obj(
  {
    schemaVersion: constant(4),
    kind,
    generated: oneOf(thresholdsGenerated, nul),
    typicalSpread: oneOf(
      obj({ frequent: classSpread, rare: classSpread }, { required: ['frequent', 'rare'] }),
      nul,
    ),
    entries: record(key, thresholdsEntry),
  },
  { required: ['schemaVersion', 'kind', 'generated', 'entries'] },
);

// ---- run-report.schema.json -----------------------------------------------------------------

const evaluationCounts = obj(
  Object.fromEntries(
    [
      'keys',
      'fromFile',
      'fromDefaults',
      'notEvaluated',
      'tooFewSamples',
      'fileEntriesNotEvaluated',
      'withBaseline',
      'lowSensitivity',
      'lowSensitivityFast',
      'approximate',
      'unseenThresholdEntries',
      'violations',
      'blockingViolations',
      'muted',
    ].map((name) => [name, count]),
  ),
  {
    required: [
      'keys',
      'fromFile',
      'fromDefaults',
      'notEvaluated',
      'tooFewSamples',
      'fileEntriesNotEvaluated',
      'withBaseline',
      'lowSensitivity',
      'lowSensitivityFast',
      'approximate',
      'unseenThresholdEntries',
      'violations',
      'blockingViolations',
      'muted',
    ],
  },
);

/** 02-REQ-49: summary of a 1.x thresholds file converted in memory. */
const legacyThresholds = obj(
  {
    schemaVersion: int({ minimum: 1, maximum: 3 }),
    entries: count,
    approximate: count,
    absolute: count,
    noMedianLimit: count,
  },
  { required: ['schemaVersion', 'entries', 'approximate', 'absolute', 'noMedianLimit'] },
);

const thresholdFileInfo = obj(
  {
    kind,
    path: nonEmpty,
    status: enumOf(['loaded', 'missing', 'invalid']),
    generated: oneOf(anyObject, nul),
    unseenKeys: arr(key),
    legacy: oneOf(legacyThresholds, nul),
  },
  { required: ['kind', 'path', 'status', 'generated', 'unseenKeys', 'legacy'] },
);

const testRef = obj(
  {
    title: str(),
    project: str(),
    file: str(),
    line: int({ minimum: 1 }),
    repeatEachIndex: int({ minimum: 0 }),
  },
  { required: ['title', 'project', 'file', 'line', 'repeatEachIndex'] },
);

const slowSample = obj(
  { duration: ms, startedAt: timestamp, test: testRef, url: nonEmpty },
  { required: ['duration', 'startedAt', 'test'] },
);

const stats = obj(
  {
    min: ms,
    avg: ms,
    max: ms,
    percentiles: record(percentileName, ms, { required: ['p50', 'p90', 'p95', 'p99'] }),
  },
  { required: ['min', 'avg', 'max', 'percentiles'] },
);

const checkProps = {
  n: int({ minimum: 1 }),
  actual: num({ minimum: 0 }),
  observed: oneOf(num({ minimum: 0, maximum: 1 }), nul),
  limit: num({ minimum: 0 }),
  passed: bool,
  blocking: bool,
  usage: nullable(num({ minimum: 0 })),
};
const checkRequired = ['rule', 'n', 'actual', 'observed', 'limit', 'passed', 'blocking', 'usage'];

/** 09-REQ-48: values of the median rule in the main pass. */
const tolerance = obj(
  {
    exceeded: bool,
    factor: num({ minimum: 1 }),
    normalized: ms,
    ratio: num({ minimum: 0 }),
    normalizedRatio: num({ minimum: 0 }),
    logRatio: num(),
    deltaMs: num(),
  },
  {
    required: [
      'exceeded',
      'factor',
      'normalized',
      'ratio',
      'normalizedRatio',
      'logRatio',
      'deltaMs',
    ],
  },
);

/** 09-REQ-48, 09-REQ-50. */
const passObservation = obj(
  {
    pass: int({ minimum: 1 }),
    actual: oneOf(ms, nul),
    limit: oneOf(num({ minimum: 0 }), nul),
    factor: oneOf(num({ minimum: 1 }), nul),
    n: int({ minimum: 0 }),
    exceeded: oneOf(bool, nul),
  },
  { required: ['pass', 'actual', 'limit', 'factor', 'n', 'exceeded'] },
);

/** 09-REQ-49, 09-REQ-50. */
const checkConfirmation = obj(
  {
    status: enumOf(['not-exceeded', 'confirmed', 'not-confirmed', 'unresolved', 'single-pass']),
    required: int({ minimum: 1 }),
    exceeded: int({ minimum: 0 }),
    passes: arr(passObservation, { minItems: 1 }),
    shard: oneOf(int({ minimum: 1 }), nul),
  },
  { required: ['status', 'required', 'exceeded', 'passes', 'shard'] },
);

/** Rules of a check (09, 5.2) with their form; legacy rules only from a migrated report (02-REQ-44). */
const CHECK_FORMS: Readonly<Record<string, Schema>> = (() => {
  const median = obj(
    {
      rule: constant('median'),
      ...checkProps,
      pass: int({ minimum: 1 }),
      confirmation: checkConfirmation,
      tolerance,
    },
    { required: [...checkRequired, 'pass', 'confirmation', 'tolerance'] },
  );
  const maxMedian = obj(
    {
      rule: constant('maxMedian'),
      ...checkProps,
      pass: int({ minimum: 1 }),
      confirmation: checkConfirmation,
    },
    { required: [...checkRequired, 'pass', 'confirmation'] },
  );
  const rate = obj(
    { rule: enumOf(['errors', 'nonSuccess']), ...checkProps },
    { required: checkRequired },
  );
  const legacy = obj(
    {
      rule: enumOf(['percentile', 'p99', 'apdex', 'wilson']),
      ...checkProps,
      hardLimitExceeded: bool,
      legacy: constant(true),
    },
    { required: [...checkRequired, 'hardLimitExceeded', 'legacy'] },
  );
  return {
    median,
    maxMedian,
    errors: rate,
    nonSuccess: rate,
    percentile: legacy,
    p99: legacy,
    apdex: legacy,
    wilson: legacy,
  };
})();

/**
 * A check: one form per rule (oneOf of the schema). The forms have disjoint `rule` values, so
 * choosing the form by `rule` gives the verdict of oneOf with clearer problems.
 */
const check: Schema = {
  expected: 'object',
  accepts: isRecord,
  check(value, pointer, sink) {
    if (!isRecord(value)) return sink.add(pointer, 'must be object', 'type');
    const rule = value.rule;
    const form =
      typeof rule === 'string' && Object.hasOwn(CHECK_FORMS, rule) ? CHECK_FORMS[rule] : undefined;
    if (form !== undefined) return form.check(value, pointer, sink);
    if (!Object.hasOwn(value, 'rule'))
      return sink.add(pointer, "must have required property 'rule'");
    sink.add(
      child(pointer, 'rule'),
      `must be one of ${Object.keys(CHECK_FORMS)
        .map((r) => `"${r}"`)
        .join(', ')}`,
    );
  },
};

const BASELINE_EVALUATION_FIELDS = [
  'center',
  'seenInPasses',
  'class',
  'spread',
  'typicalSpread',
  'fromTypicalSpread',
  'shrunkSpread',
  'usualRangePct',
  'threshold',
  'minDetectableChange',
  'modes',
  'approximate',
  'legacy',
];

/** 09-REQ-48: a measured baseline. */
const measuredBaselineEvaluation = obj(
  {
    center: ms,
    seenInPasses: int({ minimum: 1 }),
    class: enumOf(['frequent', 'rare']),
    spread: oneOf(num({ minimum: 0 }), nul),
    typicalSpread: num({ minimum: 0 }),
    fromTypicalSpread: bool,
    shrunkSpread: num({ minimum: 0 }),
    usualRangePct: int({ minimum: 0 }),
    threshold: num({ minimum: 0 }),
    minDetectableChange: num({ minimum: 1 }),
    // 08-REQ-60, D-76: groups of the pass medians of a step entry.
    modes: oneOf(
      obj(
        { groups: int({ minimum: 2 }), low: ms, high: ms },
        { required: ['groups', 'low', 'high'] },
      ),
      nul,
    ),
    approximate: constant(false),
    legacy: nul,
  },
  { required: BASELINE_EVALUATION_FIELDS },
);

/** 09-REQ-48, 08-REQ-59: an approximate baseline from a 1.x median limit (D-62). */
const approximateBaselineEvaluation = obj(
  {
    center: ms,
    seenInPasses: nul,
    class: nul,
    spread: nul,
    typicalSpread: nul,
    fromTypicalSpread: constant(false),
    shrunkSpread: num({ minimum: 0 }),
    usualRangePct: nul,
    threshold: num({ minimum: 0 }),
    minDetectableChange: num({ minimum: 1 }),
    modes: nul,
    approximate: constant(true),
    legacy: obj(
      { median: num({ exclusiveMinimum: 0 }), smallSample: oneOf(bool, nul) },
      { required: ['median', 'smallSample'] },
    ),
  },
  { required: BASELINE_EVALUATION_FIELDS },
);

const baselineEvaluation = oneOf(measuredBaselineEvaluation, approximateBaselineEvaluation);

/** 09-REQ-45, 09-REQ-48. */
const environmentFactor = obj(
  {
    pass: int({ minimum: 1 }),
    shard: oneOf(int({ minimum: 1 }), nul),
    kind,
    keys: int({ minimum: 1 }),
    medianLogRatio: oneOf(num(), nul),
    logFactor: num({ minimum: 0 }),
    factor: num({ minimum: 1 }),
    applied: bool,
    slow: bool,
    workers: obj(
      { baseline: oneOf(int({ minimum: 1 }), nul), run: int({ minimum: 1 }) },
      { required: ['baseline', 'run'] },
    ),
  },
  {
    required: [
      'pass',
      'shard',
      'kind',
      'keys',
      'medianLogRatio',
      'logFactor',
      'factor',
      'applied',
      'slow',
      'workers',
    ],
  },
);

/** 08-REQ-48. */
const passData = obj(
  { pass: int({ minimum: 1 }), n: int({ minimum: 1 }), median: ms },
  { required: ['pass', 'n', 'median'] },
);

const workloadSide = obj(
  {
    count,
    successCount: count,
    passes: int({ minimum: 1 }),
    workers: oneOf(int({ minimum: 1 }), nul),
    share: ratio,
  },
  { required: ['count', 'successCount', 'passes', 'workers', 'share'] },
);

/** 09-REQ-40. */
const workload = obj(
  {
    base: workloadSide,
    now: workloadSide,
    perPassRatio: nullable(num({ minimum: 0 })),
    shifted: bool,
  },
  { required: ['base', 'now', 'perPassRatio', 'shifted'] },
);

const keyEvaluation = obj(
  {
    result: enumOf(['pass', 'fail', 'not-evaluated']),
    reason: oneOf(enumOf(['too-few-samples', 'no-rules', 'thresholds-error', 'measure-only']), nul),
    thresholdSource: enumOf(['file', 'default']),
    limits: obj(
      {
        maxMedian: oneOf(num({ exclusiveMinimum: 0 }), nul),
        maxErrorRate: nullable(ratio),
        maxNonSuccessRate: nullable(ratio),
      },
      { required: ['maxMedian', 'maxErrorRate', 'maxNonSuccessRate'] },
    ),
    baseline: oneOf(baselineEvaluation, nul),
    checks: arr(check),
    muted: oneOf(
      obj(
        { until: isoDate, note: nonEmpty, expired: bool },
        { required: ['until', 'note', 'expired'] },
      ),
      nul,
    ),
    workload: oneOf(workload, nul),
  },
  {
    required: [
      'result',
      'reason',
      'thresholdSource',
      'limits',
      'baseline',
      'checks',
      'muted',
      'workload',
    ],
  },
);

/** Hint codes of 11-REQ-34, in rule priority order. */
export const HINT_CODES = [
  'HINT_HARD_LIMIT',
  'HINT_SLOWDOWN',
  'HINT_TAIL',
  'HINT_SHIFT',
  'HINT_OUTLIERS',
  'HINT_ERRORS_DOMINANT',
  'HINT_ERRORS_MIXED',
  'HINT_APDEX',
  'HINT_SLOW_SHARE',
  'HINT_MEDIAN_ONLY',
  'HINT_MUTED',
  'HINT_FAILED_TESTS',
  'HINT_NEAR_LIMIT',
  'HINT_STEP_OUTSIDE_REQUESTS',
] as const;

const HINT_PARAMS = [
  'rule',
  'usage',
  'medianUsage',
  'factor',
  'max',
  'rate',
  'limit',
  'label',
  'count',
  'errors',
  'label1',
  'count1',
  'label2',
  'count2',
  'label3',
  'count3',
  'apdex',
  'share',
  't',
  'n',
  'endpoints',
];

const hint = obj(
  { code: enumOf(HINT_CODES), params: record(enumOf(HINT_PARAMS), oneOf(str(), num())) },
  { required: ['code', 'params'] },
);

const histogram = oneOf(
  obj(
    {
      edges: arr(num({ minimum: 0 }), { minItems: 2, maxItems: 31 }),
      counts: arr(count, { minItems: 1, maxItems: 30 }),
    },
    { required: ['edges', 'counts'] },
  ),
  nul,
);

const testCost = obj(
  {
    title: str(),
    project: str(),
    file: str(),
    line: int({ minimum: 1 }),
    executions: int({ minimum: 1 }),
    requestCount: int({ minimum: 1 }),
    errorCount: count,
    totalMs: ms,
    maxRequestMs: msOrNull,
    keyCount: int({ minimum: 1 }),
    topKeys: arr(
      obj(
        { key, count: int({ minimum: 1 }), totalMs: ms },
        { required: ['key', 'count', 'totalMs'] },
      ),
      { maxItems: 3 },
    ),
    violatedKeys: arr(key, { maxItems: 10 }),
    violatedKeyCount: count,
  },
  {
    required: [
      'title',
      'project',
      'file',
      'line',
      'executions',
      'requestCount',
      'errorCount',
      'totalMs',
      'maxRequestMs',
      'keyCount',
      'topKeys',
      'violatedKeys',
      'violatedKeyCount',
    ],
  },
);

const waterfallRequest = obj(
  {
    offset: int({ minimum: 0 }),
    duration: msOrNull,
    key,
    status: str({ pattern: /^(?:[1-5][0-9]{2}|FAILED|ABORTED|PENDING)$/u }),
  },
  { required: ['offset', 'duration', 'key', 'status'] },
);

const waterfall = obj(
  {
    test: testRef,
    totalMs: ms,
    requestCount: int({ minimum: 1 }),
    spanMs: ms,
    requests: arr(waterfallRequest, { maxItems: 200 }),
    omitted: count,
  },
  { required: ['test', 'totalMs', 'requestCount', 'spanMs', 'requests', 'omitted'] },
);

const testBreakdown = oneOf(
  obj(
    {
      tests: arr(testCost, { maxItems: 500 }),
      omitted: count,
      waterfalls: arr(waterfall, { maxItems: 5 }),
    },
    { required: ['tests', 'omitted', 'waterfalls'] },
  ),
  nul,
);

/** 08-REQ-43. */
const cold = obj(
  {
    count: int({ minimum: 1 }),
    excluded: bool,
    reason: oneOf(constant('too-few-samples'), nul),
    durations: arr(ms, { minItems: 1, maxItems: 5 }),
    max: ms,
    warmP50: msOrNull,
    ratio: nullable(num({ minimum: 0 })),
    test: testRef,
  },
  { required: ['count', 'excluded', 'reason', 'durations', 'max', 'warmP50', 'ratio', 'test'] },
);

/** 08-REQ-47. */
const failedTiming = obj(
  { status: int({ minimum: 100, maximum: 599 }), count: int({ minimum: 1 }), p50: ms, p95: ms },
  { required: ['status', 'count', 'p50', 'p95'] },
);

const aggregateProps = {
  count,
  successCount: count,
  errorCount: count,
  fromFailedTests: count,
  testCount: count,
  statuses: record(
    str({ pattern: /^(?:[1-5][0-9]{2}|FAILED|ABORTED|PENDING|ok|error|unfinished)$/u }),
    int({ minimum: 1 }),
  ),
  timeSources: obj({ browser: count, node: count }, { required: ['browser', 'node'] }),
  stats: oneOf(stats, nul),
  ttfb: oneOf(
    obj({ p50: ms, p95: ms, otherP50: msOrNull }, { required: ['p50', 'p95', 'otherP50'] }),
    nul,
  ),
  slowest: arr(slowSample, { maxItems: 3 }),
  topTests: arr(
    obj(
      {
        title: str(),
        project: str(),
        file: str(),
        line: int({ minimum: 1 }),
        sampleCount: int({ minimum: 1 }),
      },
      { required: ['title', 'project', 'file', 'line', 'sampleCount'] },
    ),
    { maxItems: 5 },
  ),
  samples: obj({ durations: arr(ms), sampled: bool }, { required: ['durations', 'sampled'] }),
  evaluation: keyEvaluation,
  histogram,
  hints: arr(hint, { maxItems: 3 }),
  cold: oneOf(cold, nul),
  nonSuccessCount: oneOf(count, nul),
  failedTimings: arr(failedTiming, { maxItems: 5 }),
  perPass: arr(passData),
};
const aggregateRequired = [
  'count',
  'successCount',
  'errorCount',
  'fromFailedTests',
  'testCount',
  'statuses',
  'timeSources',
  'stats',
  'ttfb',
  'slowest',
  'topTests',
  'samples',
  'evaluation',
  'histogram',
  'hints',
  'cold',
  'nonSuccessCount',
  'failedTimings',
  'perPass',
];

const aggregate = obj(aggregateProps, { required: aggregateRequired });

/** Step aggregate (06-REQ-28): the aggregate fields plus location and stepErrorsFromFailedTests. */
const stepAggregate = obj(
  {
    ...aggregateProps,
    location: oneOf(
      obj({ file: nonEmpty, line: int({ minimum: 1 }) }, { required: ['file', 'line'] }),
      nul,
    ),
    stepErrorsFromFailedTests: count,
  },
  { required: [...aggregateRequired, 'location', 'stepErrorsFromFailedTests'] },
);

const hostInfo = obj(
  {
    platform: str(),
    arch: str(),
    nodeVersion: str(),
    ci: bool,
    cpuCount: int({ minimum: 1 }),
    cpuModel: str(),
  },
  { required: ['platform', 'arch', 'nodeVersion', 'ci', 'cpuCount', 'cpuModel'] },
);

const passesInfo = obj(
  {
    planned: int({ minimum: 1 }),
    completed: int({ minimum: 0 }),
    failed: arr(int({ minimum: 1 })),
  },
  { required: ['planned', 'completed', 'failed'] },
);

/** 09-REQ-50: a pass used as confirmation. */
const confirmationPass = obj(
  {
    pass: int({ minimum: 2 }),
    shard: oneOf(int({ minimum: 1 }), nul),
    extra: bool,
    status: enumOf(['completed', 'no-data', 'interrupted', 'spawn-failed']),
    keys: int({ minimum: 0 }),
    exceeded: int({ minimum: 0 }),
    tests: oneOf(
      obj(
        { expected: count, unexpected: count, flaky: count, skipped: count },
        { required: ['expected', 'unexpected', 'flaky', 'skipped'] },
      ),
      nul,
    ),
    failedOnlyHere: int({ minimum: 0 }),
    cause: oneOf(
      obj(
        {
          kind: enumOf([
            'no-results',
            'interrupted',
            'spawn-failed',
            'setup-failed',
            'tests-not-run',
            'no-samples',
          ]),
          exitCode: oneOf(int(), nul),
          failedDependencies: arr(str()),
          notRun: oneOf(int({ minimum: 0 }), nul),
          measured: oneOf(int({ minimum: 0 }), nul),
        },
        { required: ['kind', 'exitCode', 'failedDependencies', 'notRun', 'measured'] },
      ),
      nul,
    ),
    startedAt: oneOf(timestamp, nul),
    finishedAt: oneOf(timestamp, nul),
  },
  {
    required: [
      'pass',
      'shard',
      'extra',
      'status',
      'keys',
      'exceeded',
      'tests',
      'failedOnlyHere',
      'cause',
      'startedAt',
      'finishedAt',
    ],
  },
);

/** 09-REQ-50: evaluation.confirmation. */
const confirmationSummary = obj(
  {
    mode: enumOf(['extra-passes', 'run-passes', 'off']),
    maxPasses: int({ minimum: 0 }),
    passes: arr(confirmationPass),
    exceededInMainPass: int({ minimum: 0 }),
    confirmed: int({ minimum: 0 }),
    notConfirmed: int({ minimum: 0 }),
    unresolved: int({ minimum: 0 }),
    singlePass: int({ minimum: 0 }),
  },
  {
    required: [
      'mode',
      'maxPasses',
      'passes',
      'exceededInMainPass',
      'confirmed',
      'notConfirmed',
      'unresolved',
      'singlePass',
    ],
  },
);

const testsInfo = obj(
  {
    status: testsStatus,
    expected: count,
    unexpected: count,
    flaky: count,
    skipped: count,
  },
  { required: ['status', 'expected', 'unexpected', 'flaky', 'skipped'] },
);

export const runReport = obj(
  {
    schemaVersion: constant(7),
    tool,
    runId,
    mode,
    startedAt: timestamp,
    finishedAt: timestamp,
    env: envLabelOrNull,
    configDir: nonEmpty,
    // Optional (02-REQ-42): left out when neither a package name nor a repository root is known.
    suite: obj(
      { name: nonEmpty, source: enumOf(['package', 'config']) },
      { required: ['name', 'source'] },
    ),
    config: packageConfig,
    normalization: fingerprint,
    stepNormalization: oneOf(fingerprint, nul),
    ci: oneOf(
      obj(
        {
          provider: enumOf(['github', 'gitlab', 'jenkins', 'azure', 'other']),
          commit: nonEmptyOrNull,
          branch: nonEmptyOrNull,
          buildUrl: nonEmptyOrNull,
        },
        { required: ['provider', 'commit', 'branch', 'buildUrl'] },
      ),
      nul,
    ),
    host: hostInfo,
    playwright: obj({ version: str() }, { required: ['version'] }),
    passes: passesInfo,
    // 17-REQ-17: null without shards, the merged shards after PW_PERF_MODE=merge.
    shards: oneOf(
      obj(
        {
          total: int({ minimum: 1 }),
          missing: arr(int({ minimum: 1 })),
          list: arr(
            obj(
              {
                index: int({ minimum: 1 }),
                runId,
                startedAt: timestamp,
                finishedAt: timestamp,
                status: testsStatus,
                passes: passesInfo,
                tests: testsInfo,
                samples: count,
                host: hostInfo,
                buildUrl: nonEmptyOrNull,
              },
              {
                required: [
                  'index',
                  'runId',
                  'startedAt',
                  'finishedAt',
                  'status',
                  'passes',
                  'tests',
                  'samples',
                  'host',
                  'buildUrl',
                ],
              },
            ),
          ),
        },
        { required: ['total', 'missing', 'list'] },
      ),
      nul,
    ),
    runConditions: obj(
      {
        workers: int({ minimum: 1 }),
        projects: arr(
          obj(
            {
              name: str(),
              role: enumOf(['measured', 'dependency', 'teardown']),
              browserName: oneOf(str(), nul),
              repeatEach: int({ minimum: 1 }),
              retries: int({ minimum: 0 }),
              requestOnly: constant(true),
            },
            { required: ['name', 'role', 'browserName', 'repeatEach', 'retries'] },
          ),
        ),
        overriddenSettings: arr(str()),
      },
      { required: ['workers', 'projects', 'overriddenSettings'] },
    ),
    tests: testsInfo,
    evaluation: obj(
      {
        status: evaluationStatus,
        gateEnabled: bool,
        counts: obj(
          { api: evaluationCounts, step: evaluationCounts },
          { required: ['api', 'step'] },
        ),
        environment: arr(environmentFactor),
        confirmation: confirmationSummary,
      },
      { required: ['status', 'gateEnabled', 'counts', 'environment', 'confirmation'] },
    ),
    thresholdFiles: arr(thresholdFileInfo),
    warnings: arr(issue),
    toolErrors: arr(issue),
    origins: arr(
      obj(
        { origin: nonEmpty, label: str(), requestCount: count },
        { required: ['origin', 'label', 'requestCount'] },
      ),
    ),
    endpoints: record(key, aggregate),
    steps: record(key, stepAggregate),
    testBreakdown,
  },
  {
    required: [
      'schemaVersion',
      'tool',
      'runId',
      'mode',
      'startedAt',
      'finishedAt',
      'env',
      'configDir',
      'config',
      'normalization',
      'stepNormalization',
      'ci',
      'host',
      'playwright',
      'passes',
      'shards',
      'runConditions',
      'tests',
      'evaluation',
      'thresholdFiles',
      'warnings',
      'toolErrors',
      'origins',
      'endpoints',
      'steps',
      'testBreakdown',
    ],
  },
);

// ---- outcome.schema.json --------------------------------------------------------------------

export const outcomeFile = obj(
  {
    schemaVersion: constant(2),
    runId,
    // The outcome has its own modes: a check writes neither a report nor thresholds (02-REQ-34).
    mode: enumOf(['test', 'thresholds', 'check', 'measure']),
    exitCode: enumOf([0, 2, 3]),
    tests: obj({ status: testsStatus }, { required: ['status'] }),
    evaluation: obj(
      { status: evaluationStatus, gateEnabled: bool },
      { required: ['status', 'gateEnabled'] },
    ),
    toolErrors: arr(issue),
    paths: obj(
      {
        reportJson: nonEmptyOrNull,
        reportHtml: nonEmptyOrNull,
        thresholds: arr(nonEmpty),
        thresholdsDiff: nonEmptyOrNull,
      },
      { required: ['reportJson', 'reportHtml', 'thresholds', 'thresholdsDiff'] },
    ),
  },
  {
    required: [
      'schemaVersion',
      'runId',
      'mode',
      'exitCode',
      'tests',
      'evaluation',
      'toolErrors',
      'paths',
    ],
  },
);
