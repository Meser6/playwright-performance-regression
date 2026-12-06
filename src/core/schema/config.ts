// Validator for schemas/config.schema.json: the effective config snapshot in the run report
// (02-REQ-17) and the derivation settings in thresholds files. Structure only; config resolution
// with CONFIG_* codes is a separate concern (03).
import { arr, bool, constant, enumOf, int, nullable, num, obj, oneOf, record, str } from './dsl.ts';
import type { Schema } from './dsl.ts';
import { envLabelOrNull, msLimit, percentileName, ratio } from './common.ts';

const factor10 = num({ minimum: 0, maximum: 10 });
const unit = num({ minimum: 0, maximum: 1 });

export const urlPattern = oneOf(
  str({ minLength: 1 }),
  obj(
    {
      regex: str({ minLength: 1 }),
      flags: str({ pattern: /^[dgimsuyv]*$/u, format: 'regular expression flags from "dgimsuyv"' }),
    },
    { required: ['regex'] },
  ),
);

const limitByKind = (value: Schema): Schema => obj({ api: value, step: value });

const relativeMargin = obj({
  relative: factor10,
  minMs: int({ minimum: 0 }),
  smallSampleRelative: factor10,
});
const p99Margin = obj({
  relative: factor10,
  minGapMs: int({ minimum: 1 }),
  minGapRelative: factor10,
});
const apdexMargin = obj({ absolute: unit, smallSampleAbsolute: unit });
const wilsonMargin = obj({
  factor: factor10,
  add: unit,
  min: unit,
  max: unit,
  smallSampleMin: unit,
});
/** Margins of 1.x thresholds files (derivationSettings). */
const errorsMargin = obj({ factor: factor10, add: unit, min: unit });
const tSettings = obj({
  min: msLimit,
  max: msLimit,
  medianFactor: num({ minimum: 1, maximum: 10 }),
});

const enabled = bool;
const rateMargin = obj({ factor: num({ minimum: 1, maximum: 10 }), add: unit, min: unit });

const checks = obj({
  time: obj({
    median: obj({ enabled, limit: limitByKind(msLimit) }),
    percentile: obj({ level: percentileName }),
  }),
  slowShare: obj({ t: obj({ api: tSettings, step: tSettings }) }),
  errors: obj({
    enabled,
    statuses: arr(
      str({
        pattern: /^(?:[1-5]xx|[1-5][0-9]{2}|FAILED|ABORTED|PENDING)$/u,
        format: 'a status like "5xx", "429", "FAILED", "ABORTED" or "PENDING"',
      }),
      {
        uniqueItems: true,
      },
    ),
    limit: limitByKind(ratio),
    margin: rateMargin,
  }),
  nonSuccess: obj({
    enabled,
    limit: obj({ api: nullable(ratio) }),
    margin: rateMargin,
  }),
});

/** thresholds.method (03-REQ-33, 10-REQ-23): values of the comparison method. */
const method = obj({
  z: num({ minimum: 1, maximum: 10 }),
  minChangeFactor: num({ minimum: 1, maximum: 10 }),
  minChangeMs: num({ minimum: 0, maximum: 60000 }),
  shrinkWeight: num({ minimum: 0, maximum: 100 }),
  frequentMinSamplesPerPass: int({ minimum: 1, maximum: 1000 }),
  fallbackSpread: num({ minimum: 0.01, maximum: 2 }),
  approximateSpread: num({ minimum: 0.01, maximum: 2 }),
  confirmationPasses: int({ minimum: 1, maximum: 5 }),
  environmentWarnFactor: num({ minimum: 1, maximum: 10 }),
  lowSensitivityFactor: num({ minimum: 1, maximum: 100 }),
  lowSensitivityShare: unit,
  minSamples: int({ minimum: 1, maximum: 1000 }),
});

const uniqueStrings = (minLength?: number): Schema =>
  arr(str(minLength === undefined ? {} : { minLength }), { uniqueItems: true });

export const packageConfig = obj({
  $schema: str(),
  run: obj({
    env: envLabelOrNull,
    passes: obj({
      thresholds: int({ minimum: 3, maximum: 1000 }),
    }),
    grep: nullable(str({ minLength: 1 })),
    keepReporters: uniqueStrings(1),
    confirm: bool,
    overrideSlowMo: bool,
    apiOnly: bool,
  }),
  measure: obj({
    api: bool,
    resourceTypes: arr(
      enumOf([
        'document',
        'stylesheet',
        'image',
        'media',
        'font',
        'script',
        'texttrack',
        'xhr',
        'fetch',
        'eventsource',
        'manifest',
        'other',
      ]),
      { uniqueItems: true, minItems: 1 },
    ),
    ignoreExtensions: arr(
      str({ pattern: /^\.[a-z0-9]+$/u, format: 'a lowercase extension with a dot, like ".js"' }),
      { uniqueItems: true },
    ),
    include: arr(urlPattern),
    exclude: arr(urlPattern),
    excludeKnownThirdParty: bool,
    successStatuses: arr(
      str({
        pattern: /^(?:[1-5]xx|[1-5][0-9]{2})$/u,
        format: 'a status class like "2xx" or a code like "404"',
      }),
      {
        uniqueItems: true,
        minItems: 1,
      },
    ),
    coldSamples: int({ minimum: 0, maximum: 5 }),
    steps: oneOf(
      bool,
      obj({
        enabled: bool,
        include: arr(urlPattern),
        exclude: arr(urlPattern),
        maxDepth: int({ minimum: 1, maximum: 10 }),
        categories: arr(enumOf(['test.step', 'expect', 'pw:api', 'fixture', 'hook']), {
          minItems: 1,
          uniqueItems: true,
        }),
        groupBy: enumOf(['step', 'test']),
        normalizeTitles: bool,
        redactQuotedValues: bool,
      }),
    ),
    pendingTimeoutMs: int({ minimum: 0, maximum: 60000 }),
  }),
  keys: obj({
    origins: record(
      str({
        // Keys with * are host patterns, checked by resolveConfig (03-REQ-20).
        pattern: /^(?:https?:\/\/[^/?#]+|.*\*.*)$/u,
        format:
          'an origin without a path, like "https://api.example.com", or a host pattern like "https://*.ci.example.com"',
      }),
      str({
        pattern: /^[a-z0-9.-]*$/u,
        maxLength: 64,
        format: 'a label of lowercase letters, digits, "." and "-", like "api"',
      }),
    ),
    idPatterns: obj({
      number: bool,
      uuid: bool,
      hex: bool,
      token: bool,
      mixed: bool,
      prefixed: bool,
      email: bool,
    }),
    extraIdPatterns: arr(urlPattern),
    query: enumOf(['names', 'ignore']),
    keepQueryValues: uniqueStrings(1),
    dropQueryParams: uniqueStrings(1),
    keyBuilder: constant('[function]'),
    operations: arr(
      obj(
        { type: enumOf(['graphql', 'trpc']), match: urlPattern },
        { required: ['type', 'match'] },
      ),
    ),
  }),
  checks,
  gate: obj({
    tolerance: oneOf(
      int({ minimum: 0 }),
      str({
        pattern: /^(?:100|[0-9]{1,2}(?:\.[0-9]+)?)%$/u,
        format: 'an integer >= 0 (ms) or a percentage like "5%"',
      }),
    ),
    defaultThresholds: enumOf(['block', 'warn']),
    maxFailedTestShare: unit,
  }),
  thresholds: obj({
    preset: enumOf(['strict', 'normal', 'loose']),
    dir: str({ minLength: 1 }),
    filePrefix: str({
      pattern: /^[A-Za-z0-9._-]+$/u,
      format: 'a file name prefix of letters, digits, ".", "_" and "-"',
    }),
    update: enumOf(['all', 'new-only']),
    method,
    hysteresis: obj({ relative: unit, spread: unit, ratio: num({ minimum: 0, maximum: 0.01 }) }),
    loosenWarnRelative: num({ minimum: 0, maximum: 100 }),
    workloadShift: obj({ factor: nullable(num({ exclusiveMinimum: 1, maximum: 100 })) }),
  }),
  report: obj({
    dir: str({ minLength: 1 }),
    html: bool,
    junit: bool,
    jobSummary: bool,
    rawUrls: bool,
  }),
  advanced: obj({
    maxSamplesPerKey: int({ minimum: 100, maximum: 100000 }),
    seed: int({ minimum: 0, maximum: 4294967295 }),
  }),
});

export const derivationSettings = obj(
  {
    t: obj(
      { min: msLimit, max: msLimit, medianFactor: num({ minimum: 1, maximum: 10 }) },
      { required: ['min', 'max', 'medianFactor'] },
    ),
    smallSampleN: int({ minimum: 1 }),
    margins: obj(
      {
        median: relativeMargin,
        percentile: relativeMargin,
        p99: p99Margin,
        apdex: apdexMargin,
        wilson: wilsonMargin,
        errors: errorsMargin,
        nonSuccess: errorsMargin,
      },
      { required: ['median', 'percentile', 'p99', 'apdex', 'wilson', 'errors'] },
    ),
  },
  { required: ['t', 'smallSampleN', 'margins'] },
);
