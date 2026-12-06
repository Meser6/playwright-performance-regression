#!/usr/bin/env node
// Offline simulation of the 2.0 comparison method (per-key tolerance, 08 §8a, 09 §5.7) on recorded
// passes, for the calibration of the presets in the F4 campaign (v6_todo.md point 16c).
//
// The method comes from the core in src, not from a copy: the baseline of each key and the typical
// spread per class (kindBaselines, 08-REQ-50…52), the shrunk spread, tolerance t and minimal
// detectable change (baselineEvaluation, 08-REQ-53, 08-REQ-54), the approximate baseline of a 1.x
// file (08-REQ-59), the environment factor F per kind (environmentFactor, 08-REQ-55), the effective
// limit L_eff = F · max(c · exp(t), c + minChangeMs) (passExceedance, 08-REQ-56), ln and exp of
// core/stats/log (08-REQ-49) and the method settings of each preset (resolveConfig, 10-REQ-23). A
// key fails the run only when exceeded in the main pass and in every confirmation pass (3 of 3,
// 09-REQ-49); a key without samples in a confirmation pass is unresolved (09-REQ-51). The fast
// path of the simulation is checked against the product chain (evaluateKindTime + confirmCheck)
// on every A/A evaluation ("Product check" line; exit code 1 on a difference).
//
// Each --pass is one clean pass: <dir> for a run with one pass (samples from report.json) or
// <dir>#<k> for pass k of a run with pass files. Passes are grouped by worker count (meta.json or
// report.json) and evaluated by cross-validation: per evaluation a main pass, the next passes as
// confirmation passes and a baseline (the thresholds run) of B further passes. Defaults per group
// of n passes: B = min(5, n − 2), confirmations = min(confirmationPasses, n − 1 − B); groups too
// small for that (6 workers in F4-pre) are evaluated against the baseline of the largest group
// (real drift, not A/A). Reported per variant (presets strict / normal / loose, or the z values of
// --z): A/A false alarms with 0…c confirmations, unresolved runs, passes per run, the environment
// guard (EVAL_ENVIRONMENT_SLOW at environmentWarnFactor), A/A on an approximate baseline (1.x file,
// approximateSpread), synthetic drift of the test passes (multiplicative, additive, uneven per
// origin group or path family, speedup of most keys, steps), detection of one slowed key
// (--sizes) per kind and class (api frequent / rare, steps) and in the F4-pre classes (center
// ≥ 100 ms, api and steps together), the minimal detectable change per kind and class with
// THRESHOLDS_LOW_SENSITIVITY (lowSensitivityFactor / lowSensitivityShare) and go / no-go by the
// F4 criteria (D-72: A/A ≤ 5 %, ×2 on frequent api keys ≥ 80 %, MDC ≤ ×2 for ≥ 80 % of keys; rare
// api keys and steps reported without a threshold).
//
// Usage (the core is imported from src, no build needed):
//   node scripts/simulate-v2.mjs --golden
//   node scripts/simulate-v2.mjs --pass <dir>[#<k>] [--pass <dir>[#<k>] …]
//        [--z 3.5,4,5] [--method <name>=<value> …] [--baseline-passes 3,5,8]
//        [--sizes 1.25,1.5,2,3] [--quantile 50] [--seed 1] [--out <file>]
// --z           z values to compare instead of the presets (each with the normal preset's other
//               settings); --method sets any thresholds.method value (minChangeFactor, minChangeMs,
//               shrinkWeight, frequentMinSamplesPerPass, fallbackSpread, approximateSpread,
//               confirmationPasses, environmentWarnFactor, lowSensitivityFactor,
//               lowSensitivityShare, minSamples, z) for every variant;
// --baseline-passes  passes of the thresholds run (B) per cross-validation, for every worker group
//               with enough passes (gain in sensitivity against time);
// --quantile    the per-pass statistic: 50 is the method (pass median, center = median of the
//               pooled samples); 95 evaluates p95 by the same method (pass p95, center = p95 of
//               the pooled samples), v6 point 16c;
// --seed        seed of the "speedup of ~70 %" drift (keys chosen per key);
// --out         writes the result as JSON (the markdown still goes to stdout).
// Each dir is a copy of report.dir of one run: report.json, pass-1.json … pass-N.json when the run
// had several passes, optionally meta.json {label, workers}. Cold samples are the first samples of
// a key in the pass in entry order (the 1.x choice recorded in report.json; 08-REQ-41 picks them by
// start time from 2.0, which a 1-pass 1.x report cannot replay); the exclusion of tests that fail
// only in a confirmation pass (09-REQ-51) is not applied.
// --golden recomputes the golden set of 08-AC-29, 08-AC-30, 08-AC-31 and the approximate baseline
// of 08-REQ-59 / 10-REQ-32 with the core functions and prints match or MISMATCH per value (exit
// code 1 on a mismatch).
//
// History: the pre-2.0 version of this script (commit cd0c97e on chore/simulate-v2, git history)
// also simulated the plan before F4-pre (factor variants F1–F3, decisions D1/D2 with bootstrap and
// Benjamini–Hochberg, confirmation C1/C2) and the 1.x engine (deriveThresholds + evaluate); they
// need the 1.x core and were removed with 2.0. Their results and those of this method on the
// F4-pre data are recorded in npm-spec perfo/f4-campaign.md, chapters "F4-pre" and "simulate-v2".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveConfig } from '../src/core/config/index.ts';
import { confirmCheck } from '../src/core/evaluate/confirmation.ts';
import {
  baselineEvaluation,
  evaluateKindTime,
  lowSensitivityWarning,
  sensitivityOf,
} from '../src/core/evaluate/tolerance.ts';
import { roundMs, roundRatio } from '../src/core/format/index.ts';
import { parseRunReport } from '../src/core/schema/index.ts';
import { compileStatusMatcher, requestStatusLabel } from '../src/core/stats/classification.ts';
import {
  approximateTolerance,
  environmentFactor,
  kindBaselines,
  passExceedance,
} from '../src/core/stats/index.ts';
import { exp, ln, logMs } from '../src/core/stats/log.ts';
import { percentile } from '../src/core/stats/percentile.ts';

/** @typedef {import('../src/core/types/index.ts').RunReport} RunReport */
/** @typedef {import('../src/core/types/index.ts').Kind} Kind */
/** @typedef {import('../src/core/stats/index.ts').MethodSettings} MethodSettings */
/** @typedef {import('../src/core/stats/index.ts').KeyBaseline} KeyBaseline */
/** @typedef {import('../src/core/stats/index.ts').KeyPasses} KeyPasses */
/** @typedef {import('../src/core/evaluate/tolerance.ts').BaselineEvaluation} BaselineEvaluation */
/** @typedef {import('../src/core/evaluate/tolerance.ts').TypicalSpreads} TypicalSpreads */
/** @typedef {import('../src/core/evaluate/tolerance.ts').TimeKeyInput} TimeKeyInput */
/** @typedef {import('../src/core/evaluate/confirmation.ts').EvaluatedPass} EvaluatedPass */
/** @typedef {import('../src/reporter/pass-file.ts').PassEntry} PassEntry */

/**
 * Samples of one key in one pass; cold = the first coldSamples timed samples of the key in the
 * pass (entry order), warm = the rest.
 * @typedef {{ id: string, kind: Kind, warm: number[], cold: number[] }} KeySamples
 */
/** @typedef {Map<string, KeySamples>} KeyMap */
/**
 * Per-pass data of one key (08-REQ-48): evaluated samples (sorted), their number and the pass
 * statistic (median, or --quantile) rounded to 0.1 ms.
 * @typedef {{ id: string, kind: Kind, group: string, family: string, samples: number[],
 *   n: number, median: number }} PassKey
 */
/** @typedef {{ label: string, workers: number, keys: Map<string, PassKey> }} CleanPass */
/** @typedef {{ name: string, method: MethodSettings }} Variant */
/**
 * Baseline of one key with its evaluation per variant (index of VARIANTS) and the approximate
 * baseline (1.x file) per variant.
 * @typedef {{ kind: Kind, group: string, family: string, baseline: KeyBaseline,
 *   ev: BaselineEvaluation[], approx: BaselineEvaluation[] }} BaseKey
 */
/**
 * @typedef {{ keys: Map<string, BaseKey>, typical: Record<Kind, TypicalSpreads>,
 *   passes: number }} TolBaseline
 */
/** A change of the test passes: samples × mul + add per key (null: unchanged). */
/** @typedef {(k: PassKey) => [number, number] | null} Transform */
/** @typedef {{ name: string, transform: Transform }} Drift */

const KINDS = /** @type {const} */ (['api', 'step']);

// ---------------------------------------------------------------- options

const { values } = parseArgs({
  options: {
    pass: { type: 'string', multiple: true },
    golden: { type: 'boolean', default: false },
    z: { type: 'string' },
    method: { type: 'string', multiple: true },
    'baseline-passes': { type: 'string' },
    sizes: { type: 'string', default: '1.25,1.5,2,3' },
    quantile: { type: 'string', default: '50' },
    seed: { type: 'string', default: '1' },
    out: { type: 'string' },
  },
});
if ((values.pass ?? []).length === 0 && !values.golden) {
  process.stderr.write(
    'usage: node scripts/simulate-v2.mjs [--golden] [--pass <dir>[#<k>] … [--z 3.5,4,5] [--method <name>=<value> …] [--baseline-passes 3,5,8] [--sizes 1.25,1.5,2,3] [--quantile 50] [--seed 1] [--out <file>]]\n',
  );
  process.exit(2);
}

/** @param {string | undefined} text @returns {number[] | null} */
function numberList(text) {
  if (text === undefined) return null;
  const list = text.split(',').map((s) => Number(s.trim()));
  if (list.some((x) => !Number.isFinite(x))) throw new Error(`not a number list: ${text}`);
  return list;
}

/**
 * thresholds.method of a preset as the product resolves it (10-REQ-23).
 * @param {'strict' | 'normal' | 'loose'} preset
 * @returns {MethodSettings}
 */
function presetMethod(preset) {
  const resolved = resolveConfig({ thresholds: { preset } }, {});
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  return { ...resolved.value.config.thresholds.method };
}

/** --method overrides, applied to every variant. */
const OVERRIDES = /** @type {Partial<Record<keyof MethodSettings, number>>} */ ({});
for (const item of values.method ?? []) {
  const [name, value] = item.split('=');
  const normal = presetMethod('normal');
  if (name === undefined || !(name in normal) || !Number.isFinite(Number(value))) {
    throw new Error(
      `--method ${item}: expected <name>=<number>, name one of ${Object.keys(normal).join(', ')}`,
    );
  }
  OVERRIDES[/** @type {keyof MethodSettings} */ (name)] = Number(value);
}
const Z_LIST = numberList(values.z);
/** @type {Variant[]} */
const VARIANTS = (
  Z_LIST === null
    ? /** @type {const} */ (['strict', 'normal', 'loose']).map((p) => ({
        name: p,
        method: { ...presetMethod(p), ...OVERRIDES },
      }))
    : Z_LIST.map((z) => ({
        name: `z ${String(z)}`,
        method: { ...presetMethod('normal'), ...OVERRIDES, z },
      }))
).map((v) => ({ name: `${v.name} (z ${String(v.method.z)})`, method: v.method }));
/** Settings shared by all variants (everything but z). */
const SHARED = /** @type {MethodSettings} */ (VARIANTS[0]?.method);
const NORMAL_INDEX = Math.max(
  0,
  VARIANTS.findIndex((v) => v.method.z === presetMethod('normal').z),
);
const SIZES = numberList(values.sizes) ?? [];
const QUANTILE = Number(values.quantile);
const SEED = Number(values.seed);
const BASELINE_PASSES = numberList(values['baseline-passes']);
/** Go / no-go criteria for F4 (D-72, v6_todo.md point 16). */
const GO = { falseAlarm: 0.05, detect2: 0.8, coverage: 0.8 };

// ---------------------------------------------------------------- small helpers

/** FNV-1a of a text, 32 bits. @param {string} text */
function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded number in [0, 1) per text (mulberry32 step), seeded by --seed. @param {string} text */
function unit(text) {
  let t = ((hash32(text) ^ Math.imul(SEED, 0x9e3779b1)) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** @param {number[]} list */
function sorted(list) {
  return [...list].sort((a, b) => a - b);
}

/** Wilson score interval (95 %) of k successes in n. @param {number} k @param {number} n */
function wilson(k, n) {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** @param {number} x */
function percent(x) {
  return Number.isNaN(x) ? '—' : `${(x * 100).toFixed(0)} %`;
}

/** @param {number} k @param {number} n */
function share(k, n) {
  return n === 0 ? Number.NaN : k / n;
}

/** @param {number} x */
function round2(x) {
  return Math.round(x * 100) / 100 + 0;
}

/** @param {number[]} list */
function rangeOf(list) {
  return list.length === 0
    ? '—'
    : `×${round2(Math.min(...list)).toFixed(2)}–×${round2(Math.max(...list)).toFixed(2)}`;
}

/** @param {string[]} cells */
function line(cells) {
  return `| ${cells.join(' | ')} |`;
}

// ---------------------------------------------------------------- keys, groups, families

const VERSION_SEGMENT = /^(?:api|v\d+|rest|graphql|internal|public)$/iu;

/**
 * Group (origin label from the key; the baseURL origin has no label) and path family of a key,
 * for the uneven drift scenarios. Steps have one group; their family is the text before the
 * first "." or space.
 * @param {Kind} kind
 * @param {string} key
 */
function groupOf(kind, key) {
  if (kind === 'step') return { group: '(steps)', family: key.split(/[.\s]/u)[0] ?? key };
  const token = key.split(' ').find((t) => t.includes('/')) ?? '';
  let group = '(app)';
  let path = token;
  const url = /^([a-z][a-z0-9+.-]*:\/\/[^/]+)(\/.*)?$/iu.exec(token);
  if (url !== null) {
    group = url[1] ?? '(app)';
    path = url[2] ?? '/';
  } else if (!token.startsWith('/')) {
    const slash = token.indexOf('/');
    group = slash > 0 ? token.slice(0, slash) : '(app)';
    path = slash > 0 ? token.slice(slash) : token;
  }
  const segments = path.split('/').filter((s) => s !== '');
  const take = segments[0] !== undefined && VERSION_SEGMENT.test(segments[0]) ? 2 : 1;
  return { group, family: `${group} /${segments.slice(0, take).join('/')}` };
}

// ---------------------------------------------------------------- reading passes

/** @param {KeyMap} keys @param {Kind} kind @param {string} key */
function slot(keys, kind, key) {
  const id = `${kind} ${key}`;
  let entry = keys.get(id);
  if (entry === undefined) {
    entry = { id, kind, warm: [], cold: [] };
    keys.set(id, entry);
  }
  return entry;
}

/**
 * Samples per key of one pass file, with the filters of the aggregator (08-REQ-02, 08-REQ-31,
 * 08-REQ-40) and the cold samples of the pass in entry order.
 * @param {PassEntry[]} entries
 * @param {RunReport} report
 * @returns {KeyMap}
 */
function keysFromPass(entries, report) {
  const resolved = resolveConfig(
    /** @type {import('../src/core/config/index.ts').PerfConfigInput} */ (
      /** @type {unknown} */ (structuredClone(report.config))
    ),
    { source: 'snapshot' },
  );
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  const cfg = resolved.value.config;
  const isSuccess = compileStatusMatcher(cfg.measure.successStatuses);
  const coldSamples = cfg.measure.coldSamples;
  const measured = new Set(
    report.runConditions.projects.filter((p) => p.role === 'measured').map((p) => p.name),
  );
  /** @type {KeyMap} */
  const keys = new Map();
  /** @type {Map<string, number>} */
  const coldSeen = new Map();
  /** @param {Kind} kind @param {string} key @param {number} duration */
  const add = (kind, key, duration) => {
    const entry = slot(keys, kind, key);
    const seen = coldSeen.get(entry.id) ?? 0;
    if (seen < coldSamples) {
      coldSeen.set(entry.id, seen + 1);
      entry.cold.push(duration);
    } else entry.warm.push(duration);
  };
  for (const e of entries) {
    if (e[0] === 'r') {
      const s = e[2];
      if (!measured.has(s.test.project)) continue;
      const ok = typeof s.status === 'number' && isSuccess(requestStatusLabel(s));
      const usable =
        ok &&
        (s.timeSource === 'browser' || s.apiCall === true) &&
        !s.fromServiceWorker &&
        s.duration !== null;
      if (usable && s.duration !== null) add('api', e[1], s.duration);
    } else if (e[0] === 's') {
      const s = e[1];
      if (!measured.has(s.test.project)) continue;
      if (s.outcome === 'ok' && s.duration !== null && s.endTime !== null) {
        add('step', s.key, s.duration);
      }
    }
  }
  return keys;
}

/**
 * Samples per key from report.json of a run with one pass (it writes no pass file): the kept
 * samples, cold samples from the cold block.
 * @param {RunReport} report
 * @returns {KeyMap}
 */
function keysFromReport(report) {
  /** @type {KeyMap} */
  const keys = new Map();
  /** @type {[Kind, Record<string, unknown>][]} */
  const kinds = [
    ['api', report.endpoints],
    ['step', report.steps],
  ];
  for (const [kind, stats] of kinds) {
    for (const [key, raw] of Object.entries(stats)) {
      const s =
        /** @type {{ samples?: { durations: number[] }, cold?: { durations: number[], excluded: boolean } | null }} */ (
          raw
        );
      const all = [...(s.samples?.durations ?? [])];
      const cold = s.cold?.durations ?? [];
      if (s.cold !== null && s.cold !== undefined && !s.cold.excluded) {
        for (const c of cold) {
          const at = all.indexOf(c);
          if (at >= 0) all.splice(at, 1);
        }
      }
      if (all.length === 0 && cold.length === 0) continue;
      const entry = slot(keys, kind, key);
      entry.warm.push(...all);
      entry.cold.push(...cold);
    }
  }
  return keys;
}

/**
 * One key of a pass from its evaluated samples (sorted): the pass statistic in 0.1 ms.
 * @param {string} id @param {Kind} kind @param {number[]} samples sorted
 * @returns {PassKey}
 */
function passKey(id, kind, samples) {
  return {
    id,
    kind,
    ...groupOf(kind, id.slice(kind.length + 1)),
    samples,
    n: samples.length,
    median: roundMs(percentile(samples, QUANTILE) ?? Number.NaN),
  };
}

/**
 * Evaluated samples of one pass (08-REQ-48): warm samples when at least minSamples remain after
 * the cold samples of the pass, else all (08-REQ-42).
 * @param {KeyMap} keys samples of one pass
 * @returns {Map<string, PassKey>}
 */
function passKeysOf(keys) {
  /** @type {Map<string, PassKey>} */
  const out = new Map();
  for (const k of keys.values()) {
    const evaluated = k.warm.length >= SHARED.minSamples ? k.warm : [...k.warm, ...k.cold];
    if (evaluated.length === 0) continue;
    out.set(k.id, passKey(k.id, k.kind, sorted(evaluated)));
  }
  return out;
}

/** @param {string} spec `<dir>` or `<dir>#<k>` @returns {CleanPass} */
function readCleanPass(spec) {
  const at = spec.lastIndexOf('#');
  const dir = resolve(at > 0 ? spec.slice(0, at) : spec);
  const pass = at > 0 ? Number(spec.slice(at + 1)) : null;
  const parsed = parseRunReport(readFileSync(join(dir, 'report.json'), 'utf8'), 'report.json');
  if (!parsed.ok) throw new Error(`${dir}: ${JSON.stringify(parsed.issues)}`);
  const report = parsed.value;
  /** @type {{ label?: string, workers?: number }} */
  const meta = existsSync(join(dir, 'meta.json'))
    ? JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
    : {};
  const label = `${meta.label ?? basename(dir)}${pass === null ? '' : `#${String(pass)}`}`;
  const workers = meta.workers ?? report.runConditions.workers;
  if (pass === null) {
    if (report.passes.completed > 1) {
      throw new Error(`${dir}: several passes, name one as <dir>#<k>`);
    }
    return { label, workers, keys: passKeysOf(keysFromReport(report)) };
  }
  const file = join(dir, `pass-${String(pass)}.json`);
  const entries = /** @type {{ entries: PassEntry[] }} */ (JSON.parse(readFileSync(file, 'utf8')))
    .entries;
  return { label, workers, keys: passKeysOf(keysFromPass(entries, report)) };
}

// ---------------------------------------------------------------- the method (core functions)

/**
 * Baseline of a list of passes (the thresholds run, 10 chapter 5.2) with kindBaselines, and per
 * key the baseline evaluation of each variant (baselineEvaluation) and of an approximate baseline
 * with the same center (08-REQ-59).
 * @param {CleanPass[]} passes
 * @returns {TolBaseline}
 */
function tolBaseline(passes) {
  /** @type {Record<Kind, Record<string, KeyPasses>>} */
  const input = { api: {}, step: {} };
  /** @type {Map<string, PassKey>} */
  const any = new Map();
  passes.forEach((p, i) => {
    for (const [id, k] of p.keys) {
      const e = (input[k.kind][id] ??= { perPass: [], pooled: [] });
      e.perPass.push({ pass: i + 1, n: k.n, median: k.median });
      e.pooled.push(...k.samples);
      any.set(id, k);
    }
  });
  /** @type {TolBaseline['keys']} */
  const keys = new Map();
  /** @type {Record<Kind, TypicalSpreads>} */
  const typical = /** @type {Record<Kind, TypicalSpreads>} */ ({});
  for (const kind of KINDS) {
    for (const e of Object.values(input[kind])) {
      e.pooled.sort((a, b) => a - b);
      // keyBaseline takes the center as the median of the pooled samples; another quantile
      // (--quantile) is handed over as a one-element list.
      if (QUANTILE !== 50) e.pooled = [roundMs(percentile(e.pooled, QUANTILE) ?? Number.NaN)];
    }
    const { baselines, typicalSpread } = kindBaselines(input[kind], SHARED);
    typical[kind] = typicalSpread;
    for (const [id, baseline] of Object.entries(baselines)) {
      const k = any.get(id);
      if (k === undefined) continue;
      const approximate = /** @type {const} */ ({
        approximate: true,
        center: baseline.center,
        legacyMedian: baseline.center,
        smallSample: null,
      });
      keys.set(id, {
        kind,
        group: k.group,
        family: k.family,
        baseline,
        ev: VARIANTS.map((v) => baselineEvaluation(baseline, typicalSpread, v.method, 'api')),
        approx: VARIANTS.map((v) => baselineEvaluation(approximate, null, v.method, 'api')),
      });
    }
  }
  return { keys, typical, passes: passes.length };
}

/**
 * One pass with a change applied: samples × mul + add (0.1 ms) of the changed keys, statistic
 * recomputed.
 * @param {CleanPass} pass
 * @param {Transform | null} transform
 * @returns {CleanPass}
 */
function changed(pass, transform) {
  if (transform === null) return pass;
  /** @type {Map<string, PassKey>} */
  const keys = new Map();
  for (const [id, k] of pass.keys) {
    const t = transform(k);
    if (t === null || (t[0] === 1 && t[1] === 0)) keys.set(id, k);
    else {
      const [mul, add] = t;
      keys.set(id, passKey(id, k.kind, sorted(k.samples.map((v) => roundMs(v * mul + add)))));
    }
  }
  return { ...pass, keys };
}

/**
 * Evaluation of one pass against a baseline (09-REQ-43, 09-REQ-45): environment factor per kind
 * over all keys with a baseline and the exceeded keys per variant.
 * @param {TolBaseline} base
 * @param {CleanPass} pass
 * @param {{ only?: Set<string> | null, approximate?: boolean }} [opts] only: keys to judge (the
 *   factor always uses all keys); approximate: the approximate baseline of each key
 */
function evaluatePass(base, pass, opts = {}) {
  /** @type {Record<Kind, { median: number, center: number }[]>} */
  const pairs = { api: [], step: [] };
  for (const [id, k] of pass.keys) {
    const b = base.keys.get(id);
    if (b !== undefined) pairs[k.kind].push({ median: k.median, center: b.baseline.center });
  }
  const env = {
    api: environmentFactor(pairs.api, 'api'),
    step: environmentFactor(pairs.step, 'step'),
  };
  /** @type {Set<string>[]} */
  const exceeded = VARIANTS.map(() => new Set());
  const judge = opts.only ?? pass.keys.keys();
  for (const id of judge) {
    const k = pass.keys.get(id);
    const b = base.keys.get(id);
    if (k === undefined || b === undefined) continue;
    const list = opts.approximate === true ? b.approx : b.ev;
    VARIANTS.forEach((v, i) => {
      const e = list[i];
      if (e === undefined) return;
      const r = passExceedance(
        k.median,
        e.center,
        e.threshold,
        env[b.kind].logFactor,
        v.method.minChangeMs,
      );
      if (r.exceeded) exceeded[i]?.add(id);
    });
  }
  return { env, exceeded };
}

/**
 * Outcome of a run with confirmation (09-REQ-49): exceeded sets of the main pass and of each
 * confirmation pass; a key missing in a confirmation pass is unresolved (09-REQ-51).
 * @param {(Set<string> | undefined)[]} sets main pass first
 * @param {Set<string>[]} present keys with samples per pass, main pass first
 * @param {number} confirmations
 */
function confirmOutcome(sets, present, confirmations) {
  let pending = new Set(sets[0]);
  /** @type {Set<string>} */
  const unresolved = new Set();
  let passesRun = 0;
  for (let c = 1; c <= confirmations && pending.size > 0; c += 1) {
    passesRun += 1;
    /** @type {Set<string>} */
    const next = new Set();
    for (const id of pending) {
      if (!(present[c]?.has(id) ?? false)) unresolved.add(id);
      else if (sets[c]?.has(id) ?? false) next.add(id);
    }
    pending = next;
  }
  return { confirmed: pending, unresolved, passesRun };
}

/**
 * The same A/A run through the product chain: evaluateKindTime per pass and kind, confirmCheck per
 * median check of the main pass (extra passes, 1 + confirmations required). Returns the confirmed
 * and unresolved keys.
 * @param {TolBaseline} base
 * @param {CleanPass[]} ps main pass first
 * @param {Variant} variant
 * @param {number} workers
 */
function productOutcome(base, ps, variant, workers) {
  /** @type {Set<string>} */
  const confirmed = new Set();
  /** @type {Set<string>} */
  const unresolved = new Set();
  for (const kind of KINDS) {
    const time = ps.map((p, i) => {
      /** @type {Record<string, TimeKeyInput>} */
      const keys = {};
      for (const [id, b] of base.keys) {
        if (b.kind !== kind) continue;
        const k = p.keys.get(id);
        keys[id] = {
          entry: { baseline: b.baseline, maxMedian: null },
          pass: k === undefined ? null : { pass: i + 1, n: k.n, median: k.median },
        };
      }
      return evaluateKindTime({
        kind,
        pass: i + 1,
        enabled: true,
        singlePass: false,
        defaultLimit: Number.MAX_SAFE_INTEGER,
        typicalSpread: base.typical[kind],
        method: variant.method,
        workers: { baseline: workers, run: workers },
        keys,
      });
    });
    const main = time[0];
    if (main === undefined) continue;
    /** @type {EvaluatedPass[]} */
    const passes = time.slice(1).map((t, j) => ({
      pass: j + 2,
      shard: null,
      status: 'completed',
      time: /** @type {EvaluatedPass['time']} */ ({ api: null, step: null, [kind]: t }),
    }));
    for (const [id, e] of Object.entries(main.perKey)) {
      const check = e.checks.find((c) => c.rule === 'median');
      if (check === undefined) continue;
      const r = confirmCheck(check, kind, id, passes, {
        mode: 'extra-passes',
        required: ps.length,
        qualified: true,
      });
      if (r.confirmation.status === 'confirmed') confirmed.add(id);
      else if (r.confirmation.status === 'unresolved') unresolved.add(id);
    }
  }
  return { confirmed, unresolved };
}

// ---------------------------------------------------------------- scenarios

/**
 * The drift scenarios of the test passes (v6 point 0), with the group and the path family they
 * slow down chosen from the baseline keys: the largest origin group (when there are several), the
 * smallest other group, the largest path family below half of the api keys.
 * @param {TolBaseline} base
 * @returns {Drift[]}
 */
function driftScenarios(base) {
  const api = [...base.keys.entries()].filter(([, k]) => k.kind === 'api');
  /** @param {(k: BaseKey) => string} by */
  const counts = (by) => {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const [, k] of api) m.set(by(k), (m.get(by(k)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  };
  const groups = counts((k) => k.group);
  const families = counts((k) => k.family).filter(([, n]) => n >= 2 && n < api.length / 2);
  /** @type {Drift[]} */
  const list = [];
  /** @param {string} name @param {(k: PassKey) => boolean} hit @param {number} mul @param {number} add */
  const drift = (name, hit, mul, add) =>
    list.push({ name, transform: (k) => (hit(k) ? [mul, add] : null) });
  for (const m of [1.3, 1.5, 2]) drift(`api ×${String(m)}`, (k) => k.kind === 'api', m, 0);
  for (const a of [20, 50, 100]) drift(`api +${String(a)} ms`, (k) => k.kind === 'api', 1, a);
  const big = groups.length >= 2 ? groups[0] : undefined;
  if (big !== undefined) {
    for (const m of [1.5, 2]) {
      drift(`group ${big[0]} ×${String(m)}`, (k) => k.kind === 'api' && k.group === big[0], m, 0);
    }
  }
  const small =
    groups.length >= 2
      ? (groups.find(([g]) => g !== '(app)' && g !== big?.[0]) ?? groups.at(-1))
      : undefined;
  if (small !== undefined && small[0] !== big?.[0]) {
    drift(`small group ${small[0]} ×2`, (k) => k.kind === 'api' && k.group === small[0], 2, 0);
  }
  const fam = families[0];
  if (fam !== undefined) {
    for (const m of [1.5, 2]) {
      drift(`family ${fam[0]} ×${String(m)}`, (k) => k.kind === 'api' && k.family === fam[0], m, 0);
    }
  }
  // "Most keys": a seeded 70 % of the api keys, chosen per key (independent of the key list).
  drift(
    'api speedup ×0.6 of ~70 %',
    (k) => k.kind === 'api' && unit(`speedup ${k.id}`) < 0.7,
    0.6,
    0,
  );
  drift('steps ×1.5', (k) => k.kind === 'step', 1.5, 0);
  return list;
}

// ---------------------------------------------------------------- cross-validation

/**
 * @typedef {{ fail: number, unresolved: number, need1: number, need2: number, passes: number,
 *   exceededMain: number, keysJudged: number }} AaCount
 */

/** @param {number} confirmations @returns {AaCount[][]} [variant][confirmations] */
function aaCounts(confirmations) {
  return VARIANTS.map(() =>
    Array.from({ length: confirmations + 1 }, () => ({
      fail: 0,
      unresolved: 0,
      need1: 0,
      need2: 0,
      passes: 0,
      exceededMain: 0,
      keysJudged: 0,
    })),
  );
}

/**
 * Cross-validation on clean passes: per evaluation a main pass, `confirmations` following passes
 * (cyclically) and a baseline of `baselinePasses` further passes, shifted by `step` per
 * evaluation (as the F4-pre analysis). Detection on the evaluations with shift 0.
 * @param {CleanPass[]} passes
 * @param {number} baselinePasses
 * @param {number} confirmations
 * @param {number} step
 */
function crossValidate(passes, baselinePasses, confirmations, step) {
  const n = passes.length;
  const workers = passes[0]?.workers ?? 1;
  /** @type {{ t: number, conf: number[], base: number[], off: number }[]} */
  const evals = [];
  for (let t = 0; t < n; t += 1) {
    const conf = [];
    for (let j = 1; j <= confirmations; j += 1) conf.push((t + j) % n);
    for (let off = 0; off < n; off += step) {
      const used = new Set([t, ...conf]);
      const base = [];
      for (let j = 1 + off; base.length < baselinePasses && j < 3 * n; j += 1) {
        const i = (t + confirmations + j) % n;
        if (!used.has(i)) {
          base.push(i);
          used.add(i);
        }
      }
      if (base.length < baselinePasses) continue;
      const key = [...base].sort((a, b) => a - b).join(',');
      if (evals.some((e) => e.t === t && [...e.base].sort((a, b) => a - b).join(',') === key)) {
        continue;
      }
      evals.push({ t, conf, base, off });
    }
  }
  /** @type {Map<string, TolBaseline>} */
  const cache = new Map();
  const baseOf = (/** @type {number[]} */ idx) => {
    const key = [...idx].sort((a, b) => a - b).join(',');
    let b = cache.get(key);
    if (b === undefined) {
      b = tolBaseline(idx.flatMap((i) => (passes[i] === undefined ? [] : [passes[i]])));
      cache.set(key, b);
    }
    return b;
  };
  const aa = aaCounts(confirmations);
  const approx = aaCounts(confirmations);
  /** @type {Record<string, AaCount[][]>} drift name → [variant][confirmations] */
  const drift = {};
  /** @type {Record<string, { factors: Record<Kind, number[]>, guard: number[] }>} */
  const driftEnv = {};
  /** @type {Record<Kind, number[]>} */
  const factors = { api: [], step: [] };
  /** @type {Record<Kind, number[]>} */
  const medianLogRatios = { api: [], step: [] };
  /** A/A main passes with EVAL_ENVIRONMENT_SLOW per variant. */
  const guardAa = VARIANTS.map(() => 0);
  /** detection key `${variant}|${confirmations}|${size}|${group}` → [hit, trials] */
  /** @type {Record<string, [number, number]>} */
  const det = {};
  const addDet = (/** @type {string} */ k, /** @type {boolean} */ hit) => {
    const d = det[k] ?? [0, 0];
    d[0] += hit ? 1 : 0;
    d[1] += 1;
    det[k] = d;
  };
  /** @type {Record<string, number>} */
  const failedKeyKinds = {};
  let productDiffs = 0;
  let productChecks = 0;
  /**
   * @param {AaCount[][]} counts
   * @param {(Set<string> | undefined)[][]} setsPerVariant
   * @param {Set<string>[]} present
   * @param {number} judged
   * @param {((v: number, confirmed: Set<string>) => void) | null} onMax
   */
  const count = (counts, setsPerVariant, present, judged, onMax) => {
    VARIANTS.forEach((_, v) => {
      const sets = setsPerVariant[v] ?? [];
      for (let c = 0; c <= confirmations; c += 1) {
        const o = confirmOutcome(sets, present, c);
        const a = counts[v]?.[c];
        if (a === undefined) continue;
        a.keysJudged += judged;
        a.exceededMain += sets[0]?.size ?? 0;
        if (o.confirmed.size > 0) a.fail += 1;
        else if (o.unresolved.size > 0) a.unresolved += 1;
        if (o.passesRun >= 1) a.need1 += 1;
        if (o.passesRun >= 2) a.need2 += 1;
        a.passes += 1 + o.passesRun;
        if (c === confirmations) onMax?.(v, o.confirmed);
      }
    });
  };
  /** @type {Drift[] | null} */
  let drifts = null;
  for (const ev of evals) {
    const base = baseOf(ev.base);
    drifts ??= driftScenarios(base);
    const ps = [ev.t, ...ev.conf].flatMap((i) => (passes[i] === undefined ? [] : [passes[i]]));
    const present = ps.map((p) => new Set(p.keys.keys()));
    const main = ps[0];
    if (main === undefined) continue;
    const judged = [...main.keys.keys()].filter((id) => base.keys.has(id)).length;

    // A/A
    const results = ps.map((p) => evaluatePass(base, p));
    for (const r of results) {
      for (const kind of KINDS) {
        const e = r.env[kind];
        if (e.applied) factors[kind].push(e.factor);
        if (e.medianLogRatio !== null) medianLogRatios[kind].push(e.medianLogRatio);
      }
    }
    VARIANTS.forEach((v, i) => {
      const r = results[0];
      if (r !== undefined && KINDS.some((k) => r.env[k].factor >= v.method.environmentWarnFactor)) {
        guardAa[i] = (guardAa[i] ?? 0) + 1;
      }
    });
    const aaSets = VARIANTS.map((_, v) => results.map((r) => r.exceeded[v]));
    count(aa, aaSets, present, judged, (v, confirmed) => {
      const variant = VARIANTS[v];
      if (variant === undefined) return;
      if (v === NORMAL_INDEX) {
        for (const id of confirmed) {
          const b = base.keys.get(id);
          if (b === undefined) continue;
          const g = `${b.kind} ${b.baseline.class}`;
          failedKeyKinds[g] = (failedKeyKinds[g] ?? 0) + 1;
        }
      }
      // The product chain on the same passes must confirm the same keys.
      const o = confirmOutcome(aaSets[v] ?? [], present, confirmations);
      const product = productOutcome(base, ps, variant, workers);
      productChecks += 1;
      const same = (/** @type {Set<string>} */ a, /** @type {Set<string>} */ b) =>
        a.size === b.size && [...a].every((x) => b.has(x));
      if (!same(o.confirmed, product.confirmed) || !same(o.unresolved, product.unresolved)) {
        productDiffs += 1;
      }
    });

    // A/A on an approximate baseline (1.x file, 08-REQ-59)
    const approxResults = ps.map((p) => evaluatePass(base, p, { approximate: true }));
    count(
      approx,
      VARIANTS.map((_, v) => approxResults.map((r) => r.exceeded[v])),
      present,
      judged,
      null,
    );

    // Drift of the test passes
    for (const d of drifts) {
      const dr = ps.map((p) => evaluatePass(base, changed(p, d.transform)));
      count(
        (drift[d.name] ??= aaCounts(confirmations)),
        VARIANTS.map((_, v) => dr.map((r) => r.exceeded[v])),
        present,
        judged,
        null,
      );
      const e = (driftEnv[d.name] ??= {
        factors: { api: [], step: [] },
        guard: VARIANTS.map(() => 0),
      });
      const first = dr[0];
      if (first !== undefined) {
        for (const kind of KINDS)
          if (first.env[kind].applied) e.factors[kind].push(first.env[kind].factor);
        VARIANTS.forEach((v, i) => {
          if (KINDS.some((k) => first.env[k].factor >= v.method.environmentWarnFactor)) {
            e.guard[i] = (e.guard[i] ?? 0) + 1;
          }
        });
      }
    }

    if (ev.off !== 0) continue;
    // Detection: one key slowed down (samples × k) in every pass of the evaluation.
    for (const id of main.keys.keys()) {
      const b = base.keys.get(id);
      if (b === undefined || !present.every((s) => s.has(id))) continue;
      for (const k of SIZES) {
        const only = new Set([id]);
        const slowed = (/** @type {PassKey} */ x) =>
          x.id === id ? /** @type {[number, number]} */ ([k, 0]) : null;
        const hits = ps.map((p) => evaluatePass(base, changed(p, slowed), { only }).exceeded);
        VARIANTS.forEach((v, i) => {
          if (results[0]?.exceeded[i]?.has(id) ?? false) return;
          for (let c = 0; c <= confirmations; c += 1) {
            let hit = true;
            for (let j = 0; j <= c; j += 1) hit &&= hits[j]?.[i]?.has(id) ?? false;
            const at = `${String(i)}|${String(c)}|${String(k)}`;
            if (b.baseline.center * (k - 1) > v.method.minChangeMs) {
              addDet(`${at}|${b.kind} ${b.baseline.class}`, hit);
              addDet(`${at}|${b.kind}`, hit);
            }
            // The F4-pre filter and classes: baseline center ≥ 100 ms, api and step together.
            if (b.baseline.center >= 100) addDet(`${at}|${b.baseline.class} c≥100`, hit);
          }
        });
      }
    }
  }
  return {
    evals: evals.length,
    detEvals: evals.filter((e) => e.off === 0).length,
    aa,
    approx,
    drift,
    driftEnv,
    guardAa,
    det,
    factors,
    medianLogRatios,
    failedKeyKinds,
    product: { checks: productChecks, diffs: productDiffs },
  };
}

/**
 * MDC distribution of one baseline (08-REQ-54): median per kind and class, share of keys with
 * MDC ≤ ×2 (coverage criterion) and THRESHOLDS_LOW_SENSITIVITY per kind (09-REQ-46).
 * @param {TolBaseline} base
 * @param {number} v variant index
 */
function mdcSummary(base, v) {
  /** @type {Record<string, { keys: number, median: number, upTo2: number, k1: number, low: number, fast: number }>} */
  const out = {};
  const all = [...base.keys.values()];
  const method = VARIANTS[v]?.method ?? SHARED;
  for (const g of [
    'api frequent',
    'api rare',
    'step frequent',
    'step rare',
    'api',
    'step',
    'all',
  ]) {
    const list = all.filter(
      (b) => g === 'all' || g === b.kind || `${b.kind} ${b.baseline.class}` === g,
    );
    const m = sorted(list.map((b) => b.ev[v]?.minDetectableChange ?? Number.NaN));
    out[g] = {
      keys: m.length,
      median: m.length === 0 ? Number.NaN : round2(percentile(m, 50) ?? Number.NaN),
      upTo2: share(m.filter((x) => x <= 2).length, m.length),
      k1: list.filter((b) => b.baseline.seenInPasses === 1).length,
      low: m.filter((x) => x >= method.lowSensitivityFactor).length,
      fast: list.filter((b) => {
        const ev = b.ev[v];
        return ev !== undefined && sensitivityOf(ev, method) === 'fast';
      }).length,
    };
  }
  /** @type {Record<string, boolean>} */
  const warning = {};
  for (const kind of KINDS) {
    const s = out[kind];
    warning[kind] =
      s !== undefined &&
      lowSensitivityWarning(
        kind,
        { withBaseline: s.keys, lowSensitivity: s.low, lowSensitivityFast: s.fast },
        base.passes,
        method,
      ) !== null;
  }
  return { groups: out, warning };
}

// ---------------------------------------------------------------- golden self-check (08-AC-29…31)

/** Recomputes the golden set of 08-AC-29, 08-AC-30, 08-AC-31 and 10-REQ-32; returns mismatches. */
function goldenCheck() {
  /** @type {string[]} */
  const lines = [];
  let bad = 0;
  /** @param {string} what @param {unknown} got @param {unknown} want */
  const eq = (what, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) bad += 1;
    lines.push(
      `${ok ? 'match   ' : 'MISMATCH'} ${what}: ${JSON.stringify(got)}${ok ? '' : ` (spec ${JSON.stringify(want)})`}`,
    );
  };
  const normal = presetMethod('normal');
  // 08-AC-31
  // The listed values are the correctly rounded results; the algorithm of 08-REQ-49 may differ
  // from them in the last bit, so they are checked with the relative error bound of 08-AC-31.
  /** @type {[string, number, number][]} */
  const controls = [
    ['ln(2)', ln(2), 0.6931471805599453],
    ['ln(1.1)', ln(1.1), 0.0953101798043249],
    ['exp(1)', exp(1), 2.718281828459045],
    ['exp(0.5)', exp(0.5), 1.6487212707001282],
    ['ln(10)', ln(10), 2.302585092994046],
  ];
  for (const [what, got, want] of controls) {
    const exact =
      got === want ? 'exact' : `algorithm gives ${String(got)}, spec lists ${String(want)}`;
    eq(`${what} within 1e-14 (${exact})`, Math.abs(got - want) / Math.abs(want) <= 1e-14, true);
  }
  let errLn = 0;
  for (let i = 1; i <= 100000; i += 1) {
    const x = (74000 * i) / 100000;
    errLn = Math.max(
      errLn,
      Math.abs(ln(x) - Math.log(x)) / Math.max(Math.abs(Math.log(x)), 1e-300),
    );
  }
  let errExp = 0;
  for (let i = 0; i < 40000; i += 1) {
    const x = -20 + (40 * i) / 39999;
    errExp = Math.max(errExp, Math.abs(exp(x) - Math.exp(x)) / Math.exp(x));
  }
  eq('ln max rel error vs Math.log ≤ 1e-14 (10^5 x in (0, 74000])', errLn <= 1e-14, true);
  eq('exp max rel error vs Math.exp ≤ 1e-14 (4·10^4 x in [−20, 20])', errExp <= 1e-14, true);

  // 08-AC-29
  /** @type {[string, number[][]][]} */
  const thr = [
    [
      'orders',
      [
        [188, 196, 204, 251],
        [190, 205, 214, 230],
        [183, 191, 199, 260],
        [195, 201, 209, 222],
        [180, 186, 194, 240],
      ],
    ],
    [
      'customers',
      [
        [410, 455, 520],
        [430, 470, 610],
        [395, 440, 500],
        [420, 462, 515],
        [405, 448, 530],
      ],
    ],
    [
      'ping',
      [
        [26, 28, 29, 31, 33, 40],
        [27, 29, 30, 32, 35, 38],
        [25, 27, 29, 30, 31, 45],
        [26, 28, 30, 31, 34, 36],
        [27, 28, 29, 30, 32, 39],
      ],
    ],
    ['reports', [[820], [1010], [760], [905], [1340]]],
    [
      'invoices',
      [
        [310, 352],
        [298, 330],
        [340, 395],
        [305, 341],
        [322, 360],
      ],
    ],
    ['users', [[150], [162], [141], [175], [158]]],
    ['export', [[], [], [1500], [], []]],
  ];
  /** @param {string} id @param {number[]} samples */
  const golden = (id, samples) => passKey(`api ${id}`, 'api', sorted(samples));
  /** @type {CleanPass[]} */
  const passes = [0, 1, 2, 3, 4].map((i) => ({
    label: `golden#${String(i + 1)}`,
    workers: 1,
    keys: new Map(
      thr.flatMap(([id, ps]) => {
        const s = ps[i] ?? [];
        return s.length === 0 ? [] : [[`api ${id}`, golden(id, s)]];
      }),
    ),
  }));
  const base = tolBaseline(passes);
  eq('s0 api frequent', base.typical.api.frequent, { value: 0.0257, keys: 3 });
  eq('s0 api rare', base.typical.api.rare, { value: 0.0813, keys: 3 });
  /** @type {[string, number[], number, number, number, string, number | null, number, number, number, number][]} */
  const want = [
    [
      'orders',
      [200, 209.5, 195, 205, 190],
      200,
      5,
      20,
      'frequent',
      0.0388,
      0.0329,
      0.1442,
      1.16,
      3,
    ],
    [
      'customers',
      [455, 470, 440, 462, 448],
      455,
      5,
      15,
      'frequent',
      0.0257,
      0.0257,
      0.1126,
      1.12,
      3,
    ],
    ['ping', [30, 31, 29.5, 30.5, 29.5], 30, 5, 30, 'frequent', 0.0216, 0.0237, 0.1038, 1.11, 2],
    ['reports', [820, 1010, 760, 905, 1340], 905, 5, 5, 'rare', 0.2213, 0.1667, 0.7304, 2.08, 18],
    ['invoices', [331, 314, 367.5, 323, 341], 335, 5, 10, 'rare', 0.0603, 0.0716, 0.3137, 1.37, 7],
    ['users', [150, 162, 141, 175, 158], 158, 5, 5, 'rare', 0.0813, 0.0813, 0.3562, 1.43, 8],
    ['export', [1500], 1500, 1, 1, 'rare', null, 0.0813, 0.4599, 1.58, 8],
  ];
  /** @param {string} id */
  const evalOf = (id) => {
    const b = base.keys.get(`api ${id}`);
    return b === undefined
      ? null
      : { b, e: baselineEvaluation(b.baseline, base.typical.api, normal, 'api') };
  };
  for (const [id, pm, c, K, n, cls, s, sp, t, mdc, range] of want) {
    const x = evalOf(id);
    if (x === null) {
      eq(`${id} present`, false, true);
      continue;
    }
    const { b, e } = x;
    eq(
      `08-AC-29 ${id} passMedians, center, K, samples, class, s, s′, t, MDC, range`,
      [
        b.baseline.passMedians,
        b.baseline.center,
        b.baseline.seenInPasses,
        b.baseline.samples,
        b.baseline.class,
        b.baseline.spread,
        e.shrunkSpread,
        e.threshold,
        e.minDetectableChange,
        e.usualRangePct,
      ],
      [pm, c, K, n, cls, s, sp, t, mdc, range],
    );
  }
  eq(
    'ln 1.1 floor binds no key',
    thr.every(([id]) => (evalOf(id)?.e.threshold ?? 0) > roundRatio(ln(1.1))),
    true,
  );

  // 08-AC-30: one pass per run, medians per key (run 1 orders from its samples)
  const order = ['orders', 'customers', 'ping', 'reports', 'invoices', 'users', 'export'];
  /** @type {(number | number[] | null)[][]} */
  const runs = [
    [[860, 890, 910, 940], 470, 68, 1180, 353.5, 166, 1610],
    [900, 470, 68, 950, 353.5, 166, 3900],
    [102, 470, 16.5, 590, 177, 166, 805],
    [283, 637, 42, 1148, 463.5, 210, 2100],
    [900, 470, 68, 1180, null, null, null],
  ];
  /** @param {number} r @returns {Map<string, PassKey>} */
  const runPass = (r) => {
    /** @type {Map<string, PassKey>} */
    const keys = new Map();
    (runs[r] ?? []).forEach((v, i) => {
      if (v === null) return;
      keys.set(order[i] ?? '', golden(order[i] ?? '', Array.isArray(v) ? v : [v]));
    });
    return keys;
  };
  /** @type {[number, number, number | null, boolean][]} run: lnF, F(2), medianLogRatio (null: not checked), applied */
  const envWant = [
    [0.0708, 1.07, null, true],
    [0.0538, 1.06, null, true],
    [0, 1, -0.5978, true],
    [0.3365, 1.4, null, true],
    [0, 1, 0.5418, false],
  ];
  /** @type {Record<number, Record<string, Partial<import('../src/core/stats/index.ts').PassExceedance>>>} */
  const keyWant = {
    0: {
      orders: { limit: 268.4, normalized: 838.5, ratio: 4.5, logRatio: 1.4333, exceeded: true },
      ping: { ratio: 2.27, logRatio: 0.7475, deltaMs: 33.4, limit: 85.9, exceeded: false },
      customers: { limit: 546.6, exceeded: false },
      reports: { limit: 2016.6, ratio: 1.3, exceeded: false },
      invoices: { limit: 492.1, exceeded: false },
      users: { limit: 242.2, exceeded: false },
      export: { limit: 2550.2, exceeded: false },
    },
    1: {
      export: { ratio: 2.6, normalized: 3695.7, logRatio: 0.9017, limit: 2507.2, exceeded: true },
      orders: { limit: 263.9, exceeded: true },
      customers: { exceeded: false },
      ping: { exceeded: false },
      reports: { exceeded: false },
      invoices: { exceeded: false },
      users: { exceeded: false },
    },
    2: {
      customers: { limit: 509.3, exceeded: false },
      users: { limit: 225.7, exceeded: false },
      orders: { exceeded: false },
      ping: { exceeded: false },
      reports: { exceeded: false },
      invoices: { exceeded: false },
      export: { exceeded: false },
    },
    3: Object.fromEntries(
      order.map((id) => [
        id,
        id === 'orders' ? { limit: 350.1, exceeded: false } : { exceeded: false },
      ]),
    ),
    4: {
      orders: { limit: 250, exceeded: true },
      ping: { limit: 80, exceeded: false },
      customers: { exceeded: false },
      reports: { exceeded: false },
    },
  };
  for (let r = 0; r < runs.length; r += 1) {
    const keys = runPass(r);
    const pairs = [...keys].map(([id, k]) => ({
      median: k.median,
      center: evalOf(id)?.b.baseline.center ?? Number.NaN,
    }));
    const env = environmentFactor(pairs, 'api');
    const [lnF, F2, mlr, applied] = envWant[r] ?? [0, 0, null, false];
    eq(
      `08-AC-30 run ${String(r + 1)} lnF, F, applied`,
      [env.logFactor, env.factor, env.applied],
      [lnF, F2, applied],
    );
    if (mlr !== null) eq(`08-AC-30 run ${String(r + 1)} median d`, env.medianLogRatio, mlr);
    for (const [id, w] of Object.entries(keyWant[r] ?? {})) {
      const x = evalOf(id);
      const k = keys.get(id);
      if (x === null || k === undefined) continue;
      const got = passExceedance(
        k.median,
        x.e.center,
        x.e.threshold,
        env.logFactor,
        normal.minChangeMs,
      );
      const picked = Object.fromEntries(
        Object.keys(w).map((f) => [f, got[/** @type {keyof typeof got} */ (f)]]),
      );
      eq(`08-AC-30 run ${String(r + 1)} ${id}`, picked, w);
    }
  }
  // run 3 without the clamp: F ×0.55, customers m′ 854.5 and exceeded
  {
    const keys = runPass(2);
    const d = sorted(
      [...keys].map(([id, k]) => logMs(k.median) - logMs(evalOf(id)?.b.baseline.center ?? 1)),
    );
    const lnF = roundRatio(percentile(d, 50) ?? 0);
    const x = evalOf('customers');
    if (x !== null) {
      const got = passExceedance(470, x.e.center, x.e.threshold, lnF, normal.minChangeMs);
      eq(
        '08-AC-30 run 3 without clamp: F, customers m′, exceeded',
        [round2(exp(lnF)), got.normalized, got.exceeded],
        [0.55, 854.5, true],
      );
    }
  }
  // 10-REQ-32 / 08-REQ-59: approximate baseline
  const ta = approximateTolerance(normal);
  eq('08-REQ-59 normal t_a, MDC', [ta.threshold, ta.minDetectableChange], [0.4, 1.49]);
  eq(
    '08-REQ-59 MDC strict / normal / loose',
    /** @type {const} */ (['strict', 'normal', 'loose']).map(
      (p) => approximateTolerance(presetMethod(p)).minDetectableChange,
    ),
    [1.42, 1.49, 1.65],
  );
  eq(
    '10-REQ-32 c 500 L_eff',
    passExceedance(0, 500, ta.threshold, 0, normal.minChangeMs).limit,
    746,
  );
  eq(
    '10-REQ-32 c 180 L_eff',
    passExceedance(0, 180, ta.threshold, 0, normal.minChangeMs).limit,
    268.6,
  );
  return { lines, bad };
}

// ---------------------------------------------------------------- the simulation

/**
 * Baseline passes for the MDC summary and the runs of other worker counts: passes 2 … B + 1 of a
 * group with more than B passes, all passes of a group with exactly B.
 * @param {CleanPass[]} list @param {number} B
 */
function mdcPasses(list, B) {
  if (list.length > B) return list.slice(1, 1 + B);
  return list.length === B ? list : null;
}

/** @param {AaCount | undefined} a @param {number} evals */
function aaCells(a, evals) {
  if (a === undefined) return ['—', '—', '—', '—', '—', '—', '—'];
  const [lo, hi] = wilson(a.fail, evals);
  return [
    `${percent(share(a.fail, evals))} (${String(a.fail)}/${String(evals)}; ${percent(lo ?? Number.NaN)}–${percent(hi ?? Number.NaN)})`,
    percent(share(a.unresolved, evals)),
    percent(share(a.need1, evals)),
    percent(share(a.need2, evals)),
    (a.passes / evals).toFixed(2),
    (a.exceededMain / evals).toFixed(1),
    percent(share(a.exceededMain, a.keysJudged)),
  ];
}

/**
 * The per-key tolerance simulation (08 §8a, 09 §5.7) on clean passes, as markdown.
 * @param {CleanPass[]} all
 */
function toleranceSimulation(all) {
  /** @type {Map<number, CleanPass[]>} */
  const byWorkers = new Map();
  for (const p of all) byWorkers.set(p.workers, [...(byWorkers.get(p.workers) ?? []), p]);
  const largest = [...byWorkers.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const md = [];
  let productDiffs = 0;
  md.push('# simulate-v2: per-key tolerance (2.0, 08 §8a, 09 §5.7)');
  md.push('');
  const shared = Object.entries(SHARED)
    .filter(([k]) => k !== 'z')
    .map(([k, v]) => `${k} ${String(v)}`)
    .join(', ');
  md.push(
    `Clean passes: ${[...byWorkers].map(([w, l]) => `${String(l.length)} × ${String(w)} worker(s) (${l.map((p) => p.label).join(', ')})`).join('; ')}. Variants: ${VARIANTS.map((v) => v.name).join(', ')}. Method settings (thresholds.method, src defaults${Object.keys(OVERRIDES).length > 0 ? ' with --method' : ''}): ${shared}. Pass statistic: ${QUANTILE === 50 ? 'median (the method)' : `p${String(QUANTILE)} (--quantile)`}.`,
  );
  md.push('');
  md.push(
    'Cross-validation: each evaluation takes a main pass, the next passes as confirmation passes and a baseline (thresholds run) of further passes; A/A = no change. "fail" = some key exceeded in the main pass and in every confirmation pass (confirmed, exit code 2); "unresolved" = no confirmed key, but an exceeded key had no samples in a confirmation pass (09-REQ-51, exit code 3). Detection: one key slowed down (samples × k) in every pass; counted when exceeded in the main pass and in every confirmation pass; keys exceeded in the main pass without the slowdown are skipped; keys where c · (k − 1) > minChangeMs. Columns "c≥100" use the F4-pre filter and classes (baseline center ≥ 100 ms, api and step keys together), for comparison with f4-campaign.md.',
  );
  /** @type {Record<string, unknown>} */
  const summary = {};
  /** @type {{ name: string, cv: ReturnType<typeof crossValidate>, confirmations: number, base: CleanPass[] | null }[]} */
  const done = [];
  for (const [workers, passes] of byWorkers) {
    const n = passes.length;
    const list = BASELINE_PASSES ?? [Math.min(5, n - 2)];
    for (const B of list) {
      const confirmations = Math.min(SHARED.confirmationPasses, n - 1 - B);
      if (B < 2 || confirmations < 0) continue;
      const step = Math.max(1, n - B - confirmations - 1);
      const cv = crossValidate(passes, B, confirmations, step);
      productDiffs += cv.product.diffs;
      const name = `${String(workers)} worker(s), baseline ${String(B)} passes`;
      summary[name] = cv;
      done.push({ name, cv, confirmations, base: mdcPasses(passes, B) });
      md.push('');
      md.push(
        `## ${String(workers)} worker(s): baseline ${String(B)} passes, test 1 pass, up to ${String(confirmations)} confirmation pass(es)`,
      );
      md.push('');
      md.push(
        `Evaluations: ${String(cv.evals)} (detection on ${String(cv.detEvals)}). Product check (evaluateKindTime + confirmCheck on every A/A evaluation and variant): ${cv.product.diffs === 0 ? `${String(cv.product.checks)} of ${String(cv.product.checks)} identical` : `${String(cv.product.diffs)} of ${String(cv.product.checks)} DIFFER`}.`,
      );
      md.push('');
      md.push('### A/A');
      md.push('');
      const head = [
        'fail',
        'unresolved (code 3)',
        'needs confirmation pass 1',
        'needs pass 2',
        'passes per run',
        'exceeded keys in main pass / run',
        'share of judged keys',
      ];
      md.push(line(['variant', 'confirmations', ...head]));
      md.push(line(Array(2 + head.length).fill('---')));
      VARIANTS.forEach((v, i) => {
        for (let c = 0; c <= confirmations; c += 1) {
          md.push(line([v.name, String(c), ...aaCells(cv.aa[i]?.[c], cv.evals)]));
        }
      });
      md.push('');
      md.push(
        `Confirmed false alarms by class (${VARIANTS[NORMAL_INDEX]?.name ?? ''}, ${String(confirmations)} confirmations): ${
          Object.entries(cv.failedKeyKinds)
            .map(([g, k]) => `${g} ${String(k)}`)
            .join(', ') || 'none'
        }.`,
      );
      md.push('');
      md.push(
        `Environment factor F over all evaluated passes: api ${rangeOf(cv.factors.api)}, step ${rangeOf(cv.factors.step)}; median d before the clamp: api ${rangeOf(cv.medianLogRatios.api.map((x) => exp(x)))}, step ${rangeOf(cv.medianLogRatios.step.map((x) => exp(x)))} (as ×). Guard EVAL_ENVIRONMENT_SLOW in A/A main passes: ${VARIANTS.map((v, i) => `${v.name} ${percent(share(cv.guardAa[i] ?? 0, cv.evals))} (at ×${String(v.method.environmentWarnFactor)})`).join(', ')}.`,
      );
      md.push('');
      md.push(
        `### A/A on an approximate baseline (1.x file, approximateSpread ${String(SHARED.approximateSpread)}, center = baseline center), ${String(confirmations)} confirmations`,
      );
      md.push('');
      md.push(line(['variant', ...head]));
      md.push(line(Array(1 + head.length).fill('---')));
      VARIANTS.forEach((v, i) => {
        md.push(line([v.name, ...aaCells(cv.approx[i]?.[confirmations], cv.evals)]));
      });
      md.push('');
      md.push(
        `### Drift of the test passes (main and confirmation passes; not a regression), ${String(confirmations)} confirmations`,
      );
      md.push('');
      md.push(
        line([
          'drift',
          'F api',
          'F step',
          ...VARIANTS.map((v) => `fail ${v.name}`),
          'guard (normal)',
        ]),
      );
      md.push(line(Array(4 + VARIANTS.length).fill('---')));
      for (const [name, counts] of Object.entries(cv.drift)) {
        const e = cv.driftEnv[name];
        md.push(
          line([
            name,
            rangeOf(e?.factors.api ?? []),
            rangeOf(e?.factors.step ?? []),
            ...VARIANTS.map((_, i) => {
              const a = counts[i]?.[confirmations];
              return a === undefined
                ? '—'
                : `${percent(share(a.fail, cv.evals))} (${String(a.fail)})`;
            }),
            percent(share(e?.guard[NORMAL_INDEX] ?? 0, cv.evals)),
          ]),
        );
      }
      md.push('');
      md.push('### Detection (one slowed key, exceeded in every pass)');
      md.push('');
      const groups = ['api frequent', 'api rare', 'step frequent', 'step rare', 'step'];
      md.push(
        line([
          'variant',
          'confirmations',
          'size',
          ...groups,
          'frequent c≥100 (api + step)',
          'rare c≥100 (api + step)',
        ]),
      );
      md.push(line(Array(5 + groups.length).fill('---')));
      VARIANTS.forEach((v, i) => {
        for (let c = 0; c <= confirmations; c += 1) {
          for (const k of SIZES) {
            const cell = (/** @type {string} */ g) => {
              const d = cv.det[`${String(i)}|${String(c)}|${String(k)}|${g}`];
              return d === undefined || d[1] === 0
                ? '—'
                : `${percent(d[0] / d[1])} (${String(d[1])})`;
            };
            md.push(
              line([
                v.name,
                String(c),
                `×${String(k)}`,
                ...groups.map(cell),
                cell('frequent c≥100'),
                cell('rare c≥100'),
              ]),
            );
          }
        }
      });
    }
  }
  // MDC distribution and THRESHOLDS_LOW_SENSITIVITY
  /** @type {Record<string, unknown>} */
  const mdcOut = {};
  for (const [workers, passes] of byWorkers) {
    for (const B of BASELINE_PASSES ?? [5]) {
      const list = mdcPasses(passes, B);
      if (list === null || list.length < 2) continue;
      const base = tolBaseline(list);
      const name = `${String(workers)} worker(s), ${list.map((p) => p.label).join(', ')}`;
      md.push('');
      md.push(`## Minimal detectable change (baseline ${name})`);
      md.push('');
      md.push(
        `Typical spread s0: ${KINDS.flatMap((kind) =>
          /** @type {const} */ (['frequent', 'rare']).map(
            (cls) =>
              `${kind} ${cls} ${base.typical[kind][cls].value.toFixed(4)} (${String(base.typical[kind][cls].keys)} keys)`,
          ),
        ).join(', ')}.`,
      );
      md.push('');
      md.push(
        line([
          'variant',
          'group',
          'keys',
          'of them K = 1',
          'median MDC',
          'MDC ≤ ×2',
          'MDC ≥ lowSensitivityFactor',
        ]),
      );
      md.push(line(Array(7).fill('---')));
      VARIANTS.forEach((v, i) => {
        const s = mdcSummary(base, i);
        mdcOut[`${name} ${v.name}`] = s;
        for (const [g, x] of Object.entries(s.groups)) {
          md.push(
            line([
              v.name,
              g,
              String(x.keys),
              String(x.k1),
              `×${x.median.toFixed(2)}`,
              percent(x.upTo2),
              `${percent(share(x.low, x.keys))}${g === 'api' || g === 'step' ? (s.warning[g] === true ? ' → THRESHOLDS_LOW_SENSITIVITY' : ' (no warning)') : ''}`,
            ]),
          );
        }
      });
    }
  }
  // Groups too small for cross-validation against the largest group (real drift; 16g.3)
  const B0 = (BASELINE_PASSES ?? [5])[0] ?? 5;
  const refPasses = mdcPasses(largest, B0);
  if (refPasses !== null) {
    const base = tolBaseline(refPasses);
    for (const [workers, passes] of byWorkers) {
      if (passes === largest || passes.length >= 4) continue;
      md.push('');
      md.push(
        `## ${String(passes.length)} pass(es) with ${String(workers)} worker(s) against the baseline ${refPasses.map((p) => p.label).join(', ')} (${String(largest[0]?.workers)} workers; not A/A)`,
      );
      md.push('');
      const res = passes.map((p) => evaluatePass(base, p));
      VARIANTS.forEach((v, i) => {
        const sets = res.map((r) => r.exceeded[i] ?? new Set());
        const inAll = [...(sets[0] ?? [])].filter((id) => sets.every((s) => s.has(id)));
        md.push(
          `- ${v.name}: exceeded ${sets.map((s) => String(s.size)).join(' / ')} keys (${passes.map((x) => x.label).join(' / ')}), in all ${String(passes.length)}: ${String(inAll.length)}`,
        );
      });
      md.push(
        `- F: ${res.map((r, i) => `${passes[i]?.label ?? ''} api ×${r.env.api.factor.toFixed(2)}, step ×${r.env.step.factor.toFixed(2)}`).join('; ')}`,
      );
    }
  }
  // Go / no-go (F4 criteria, D-72) on the largest group with the most confirmations
  const main = done
    .filter((d) => d.base !== null)
    .sort((a, b) => b.confirmations - a.confirmations || b.cv.evals - a.cv.evals)[0];
  if (main !== undefined && main.base !== null) {
    const base = tolBaseline(main.base);
    const c = main.confirmations;
    md.push('');
    md.push(`## Go / no-go (F4 criteria, D-72; ${main.name}, ${String(c)} confirmations)`);
    md.push('');
    md.push(
      `Criteria: A/A runs failing ≤ ${percent(GO.falseAlarm)}; ×2 on frequent api keys detected in ≥ ${percent(GO.detect2)}; keys with MDC ≤ ×2 ≥ ${percent(GO.coverage)}. Rare api keys and steps: reported, no threshold (limitation described in the spec, 08-REQ-54).`,
    );
    md.push('');
    md.push(
      line([
        'variant',
        'A/A fail',
        '×2 api frequent',
        'MDC ≤ ×2 (all keys)',
        '×2 / ×3 api rare',
        '×2 / ×3 steps',
        'passes per run',
        'go',
      ]),
    );
    md.push(line(Array(8).fill('---')));
    VARIANTS.forEach((v, i) => {
      const a = main.cv.aa[i]?.[c];
      if (a === undefined) return;
      const fa = share(a.fail, main.cv.evals);
      const rate = (/** @type {number} */ k, /** @type {string} */ g) => {
        const d = main.cv.det[`${String(i)}|${String(c)}|${String(k)}|${g}`];
        return d === undefined ? Number.NaN : share(d[0], d[1]);
      };
      const det = rate(2, 'api frequent');
      const cov = mdcSummary(base, i).groups.all?.upTo2 ?? Number.NaN;
      const ok = [fa <= GO.falseAlarm, det >= GO.detect2, cov >= GO.coverage];
      const mark = (/** @type {number} */ x, /** @type {boolean | undefined} */ good) =>
        `${percent(x)} ${good === true ? '✓' : '✗'}`;
      md.push(
        line([
          v.name,
          mark(fa, ok[0]),
          mark(det, ok[1]),
          mark(cov, ok[2]),
          `${percent(rate(2, 'api rare'))} / ${percent(rate(3, 'api rare'))}`,
          `${percent(rate(2, 'step'))} / ${percent(rate(3, 'step'))}`,
          (a.passes / main.cv.evals).toFixed(2),
          ok.every(Boolean) ? 'go' : 'no-go',
        ]),
      );
    });
  }
  return { md, summary, mdc: mdcOut, productDiffs };
}

// ---------------------------------------------------------------- entry

if (values.golden) {
  const golden = goldenCheck();
  process.stdout.write(
    `# simulate-v2: golden self-check (08-AC-29, 08-AC-30, 08-AC-31, 10-REQ-32)\n\n${golden.lines.join('\n')}\n\n${golden.bad === 0 ? 'All values match the spec.' : `${String(golden.bad)} mismatch(es).`}\n`,
  );
  if (golden.bad > 0) process.exitCode = 1;
}
if ((values.pass ?? []).length > 0) {
  const tol = toleranceSimulation((values.pass ?? []).map(readCleanPass));
  process.stdout.write(`${tol.md.join('\n')}\n`);
  if (tol.productDiffs > 0) process.exitCode = 1;
  if (values.out !== undefined) {
    writeFileSync(
      values.out,
      `${JSON.stringify({ variants: VARIANTS, quantile: QUANTILE, summary: tol.summary, mdc: tol.mdc }, null, 2)}\n`,
    );
  }
}
