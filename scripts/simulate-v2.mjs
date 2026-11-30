#!/usr/bin/env node
// Offline simulation of the planned 2.0.0 comparison methodology on recorded runs, before its
// specification: every key is compared with the rest of the keys of the same run (environment
// factor), the decision depends on the number of samples, and suspects are confirmed by one more
// pass. The script evaluates candidate variants of each part on the same data, so that variants
// and working values can be chosen from numbers:
//
// - factor:       F1 median of per-key median ratios per group (origin label from the key),
//                 F2 the same per base-time bucket (< 50 ms, 50–500 ms, > 500 ms),
//                 F3 robust model now ≈ a + b·base (Theil–Sen) per group;
//                 each without and with the factor clamped at ≥ 1;
// - decision:     D1 required ratio from a table depending on n,
//                 D2 seeded bootstrap of the ratio of medians + Benjamini–Hochberg;
// - confirmation: C1 samples of both passes combined and evaluated again,
//                 C2 exceeded in both passes evaluated separately.
// Keys with fewer samples than --min-samples are checked by the single-sample rule, p95 only with
// ≥ 20 samples on both sides; group suspicion, the environment guard and the 20 % rule apply to
// all variants. Scenarios applied to the test runs: none (A/A), one key slowed down (+10 %, +25 %,
// +50 %, ×2), synthetic environment drift (multiplicative, additive, uneven per group or path
// family, speedup of most keys) and drift combined with one slowed key. Besides the baseline
// against every test run, every test run is a pseudo-baseline for every other (pairs).
// With --legacy-baseline and --legacy-test the same scenarios run through the 1.x engine
// (deriveThresholds + evaluate), for the 1.x false-alarm and detection rates.
//
// Usage (the core is imported from src, no build needed):
//   node scripts/simulate-v2.mjs --golden
//   node scripts/simulate-v2.mjs --pass <dir>[#<k>] [--pass <dir>[#<k>] …]
//   node scripts/simulate-v2.mjs --baseline <dir> --test <dir> [--test <dir> …]
//        [--legacy-baseline <dir> --legacy-test <dir> [--legacy-test <dir> …]]
//        [--seed 1] [--bootstrap 400] [--min-samples 3] [--min-ms 50] [--max-inject-keys 40]
//        [--factor-keys evaluated|median]
//        [--json] [--out <file>]
// Each dir is a copy of report.dir of one run: report.json, pass-1.json … pass-N.json when the
// run had several passes (a run with 1 pass writes no pass file; its samples are then read from
// report.json), and optionally meta.json {label, mode, workers, passes, cpuLoad}. A test run with
// another worker count than the baseline or with cpuLoad true is a real-drift run: reported per
// run, not counted as A/A. --json prints the full result as JSON, --out writes it to a file (the
// markdown summary then still goes to stdout).
// Keys feeding the factor: every key evaluated on both sides (median and single-sample path) by
// default, only median-path keys with --factor-keys median. Detection is reported for all slowed
// keys and for those whose injected change exceeds --min-ms (a smaller change is no regression by
// definition); the go/no-go detection criterion uses the latter on keys with ≥ 6 test samples.
//
// Per-key tolerance (the 2.0 method after F4-pre, 08 §8a and 09 §5.7; --pass): the baseline of a
// key is its center (median of the pooled evaluated samples) and the spread of its pass medians in
// the thresholds run (08-REQ-48…51), shrunk towards the typical spread of its kind and class
// (08-REQ-52, 08-REQ-53); a pass median is exceeded above L_eff = F · max(c · exp(t), c + 50 ms)
// with t = max(ln 1.1, z · s′ · √(1 + 1/K)) and the environment factor F per kind (08-REQ-54…56);
// a key fails the run only when exceeded in the main pass and in both confirmation passes
// (09-REQ-49), a key without samples in a confirmation pass is unresolved (09-REQ-51). ln and exp
// are the deterministic functions of 08-REQ-49 (no Math.log or Math.exp in this path). Each
// --pass is one clean pass: <dir> for a run with one pass (samples from report.json) or <dir>#<k>
// for pass k of a run with pass files; passes are grouped by worker count and evaluated by
// cross-validation (3 workers: baseline 5 passes, test 1 pass, 2 confirmation passes; 1 worker:
// baseline 3, test 1, 1 confirmation), for z 3.5 / 4 / 5 (strict / normal / loose) and 0, 1 or 2
// confirmations: A/A false alarms, detection of one slowed key (×1.25 … ×3), share of runs that
// need confirmation passes, MDC per kind and class, environment factor range, go/no-go. Cold
// samples are the first samples of a key in the pass in entry order (the 1.x choice recorded in
// report.json; 08-REQ-41 picks them by start time from 2.0, which a 1-pass report cannot replay);
// the exclusion of tests that fail only in a confirmation pass (09-REQ-51) is not applied.
// --golden recomputes the golden set of 08-AC-29, 08-AC-30, 08-AC-31 and the approximate baseline
// of 08-REQ-59 / 10-REQ-32 and prints match or MISMATCH per value (exit code 1 on a mismatch).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveConfig } from '../src/core/config/index.ts';
import { evaluate } from '../src/core/evaluate/index.ts';
import { ceilTo, roundMs, roundRatio } from '../src/core/format/index.ts';
import { buildRunReport } from '../src/core/report/index.ts';
import { parseRunReport } from '../src/core/schema/index.ts';
import { compileStatusMatcher, requestStatusLabel } from '../src/core/stats/classification.ts';
import { Aggregator } from '../src/core/stats/index.ts';
import { percentile } from '../src/core/stats/percentile.ts';
import { reportSource } from '../src/core/thresholds/derive.ts';
import { deriveThresholds } from '../src/core/thresholds/index.ts';
import { replayEntries } from '../src/reporter/pass-file.ts';

/** @typedef {import('../src/core/types/index.ts').RunReport} RunReport */
/** @typedef {import('../src/core/types/index.ts').Kind} Kind */
/** @typedef {import('../src/core/config/types.ts').ResolvedConfigResult} Resolved */
/** @typedef {import('../src/core/stats/index.ts').Aggregates} Aggregates */
/** @typedef {import('../src/core/evaluate/index.ts').LoadedThresholds} LoadedThresholds */
/** @typedef {import('../src/core/evaluate/index.ts').Evaluation} Evaluation */
/** @typedef {import('../src/reporter/pass-file.ts').PassEntry} PassEntry */

/**
 * Samples of one key in one run; cold = the first coldSamples timed samples of the key in each
 * pass (08-REQ-41), warm = the rest.
 * @typedef {{ id: string, kind: Kind, key: string, group: string, family: string,
 *   warm: number[], cold: number[] }} KeySamples
 */
/** @typedef {Map<string, KeySamples>} KeyMap */
/**
 * @typedef {{ dir: string, label: string, mode: string, workers: number, passes: number,
 *   cpuLoad: boolean, source: 'pass-files' | 'report', keys: KeyMap, report: RunReport,
 *   entries: PassEntry[] | null, notes: string[] }} Run
 */
/** @typedef {{ n: number, q: number[] }} Sketch */
/**
 * Baseline of one key: n and a quantile sketch of the warm and of the cold samples.
 * @typedef {{ id: string, kind: Kind, group: string, family: string, warm: Sketch | null,
 *   cold: Sketch | null }} BaseKey
 */
/** @typedef {{ name: string, keys: Map<string, BaseKey> }} Model */
/**
 * Comparison of one key, independent of the variant.
 * @typedef {{ id: string, kind: Kind, group: string, family: string,
 *   path: 'median' | 'single' | 'none', n: number, nTest: number, medB: number, medT: number,
 *   p90B: number, p95: { b: number, t: number } | null, sketch: Sketch | null,
 *   test: number[] }} Cmp
 */
/** @typedef {{ factor: 'F1' | 'F2' | 'F3', clamp: boolean, decision: 'D1' | 'D2', confirm: 'C1' | 'C2' }} Variant */
/**
 * Decision on one pass for one variant.
 * @typedef {{ suspects: Set<string>, groups: Set<string>, evaluated: number }} PassDecision
 */
/**
 * @typedef {{ outcome: 'pass' | 'warn' | 'fail', confirmation: boolean, failedKeys: string[],
 *   failedGroups: string[], suspects: string[], guard: 'none' | 'warn' | 'fail', crowd: boolean }} RunOutcome
 */
/**
 * @typedef {{ name: string, category: 'aa' | 'inject' | 'drift' | 'combo', size: number | null,
 *   drift: string | null, injected: string | null,
 *   scale: (k: { id: string, kind: Kind, group: string, family: string }) => [number, number] }} Scenario
 */

// Working values from v6_todo.md points 0–3 (to be calibrated by this simulation).
const P = {
  minGroupKeys: 5,
  minKindKeys: 5,
  buckets: [50, 500],
  /** D1: n ≥ first → required ratio. */
  table: /** @type {[number, number][]} */ ([
    [20, 1.25],
    [6, 1.4],
    [3, 1.6],
    [1, 2],
  ]),
  minTolerance: 0.25,
  singleQuantile: 90,
  p95MinSamples: 20,
  groupRatio: 1.3,
  guardWarn: 1.3,
  guardFail: 2,
  crowdShare: 0.2,
  crowdMin: 5,
  /** Share of the failed keys in one path family or one minority group that counts as clustered. */
  clusterShare: 0.6,
  fdrQ: 0.05,
  sketchPoints: 32,
  /** Keys with at least this many test samples count as "called often" for the go/no-go check. */
  frequentN: 6,
};
const SIZES = [1.1, 1.25, 1.5, 2];
const N_BUCKETS = /** @type {const} */ (['1-2', '3-5', '6-19', '20+']);
const GO = { falseAlarm: 0.05, detect50: 0.8, confirmation: 0.1, coverage: 0.8 };

const { values } = parseArgs({
  options: {
    baseline: { type: 'string' },
    test: { type: 'string', multiple: true },
    'legacy-baseline': { type: 'string' },
    'legacy-test': { type: 'string', multiple: true },
    seed: { type: 'string', default: '1' },
    bootstrap: { type: 'string', default: '400' },
    'min-samples': { type: 'string', default: '3' },
    'min-ms': { type: 'string', default: '50' },
    'max-inject-keys': { type: 'string', default: '40' },
    'factor-keys': { type: 'string', default: 'evaluated' },
    json: { type: 'boolean', default: false },
    out: { type: 'string' },
    pass: { type: 'string', multiple: true },
    golden: { type: 'boolean', default: false },
  },
});
if (
  (values.baseline === undefined) !== ((values.test ?? []).length === 0) ||
  (values.baseline === undefined && (values.pass ?? []).length === 0 && !values.golden)
) {
  process.stderr.write(
    'usage: node scripts/simulate-v2.mjs [--golden] [--pass <dir>[#<k>] …] [--baseline <dir> --test <dir> [--test <dir> …] [--legacy-baseline <dir> --legacy-test <dir> …] [--seed 1] [--bootstrap 400] [--min-samples 3] [--min-ms 50] [--max-inject-keys 40] [--factor-keys evaluated|median] [--json] [--out <file>]]\n',
  );
  process.exit(2);
}
const SEED = Number(values.seed);
const BOOT = Number(values.bootstrap);
const MIN_SAMPLES = Number(values['min-samples']);
const MIN_MS = Number(values['min-ms']);
const MAX_INJECT = Number(values['max-inject-keys']);
const FACTOR_KEYS = values['factor-keys'] === 'median' ? 'median' : 'evaluated';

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

/** Seeded generator in [0, 1) (mulberry32), seeded by SEED and a text. @param {string} text */
function rng(text) {
  let a = (hash32(text) ^ Math.imul(SEED, 0x9e3779b1)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {number[]} list */
function sorted(list) {
  return [...list].sort((a, b) => a - b);
}

/** Percentile of an unsorted list. @param {number[]} list @param {number} p */
function pct(list, p) {
  return percentile(sorted(list), p) ?? Number.NaN;
}

/** @param {number[]} list */
function median(list) {
  return pct(list, 50);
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

/** The 32-point quantile sketch of a sample list (v6 point 3). @param {number[]} list */
function sketchOf(list) {
  if (list.length === 0) return null;
  const s = sorted(list);
  const q = [];
  for (let i = 0; i < P.sketchPoints; i += 1) {
    q.push(percentile(s, (100 * i) / (P.sketchPoints - 1)) ?? 0);
  }
  return { n: list.length, q };
}

/** @param {Sketch} sketch @param {number} p */
function sketchQ(sketch, p) {
  return percentile(sketch.q, p) ?? Number.NaN;
}

// ---------------------------------------------------------------- keys, groups, families

const VERSION_SEGMENT = /^(?:api|v\d+|rest|graphql|internal|public)$/iu;

/**
 * Group (origin label from the key; the baseURL origin has no label) and path family of a key.
 * Steps have one group; their family is the text before the first "." or space.
 * @param {Kind} kind
 * @param {string} key
 */
function groupOf(kind, key) {
  if (kind === 'step') {
    return { group: '(steps)', family: key.split(/[.\s]/u)[0] ?? key };
  }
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

// ---------------------------------------------------------------- reading runs

/**
 * The run's config resolved from its snapshot, like the reporter.
 * @param {RunReport} report
 * @returns {Resolved}
 */
function configOf(report) {
  const input = /** @type {import('../src/core/config/index.ts').PerfConfigInput} */ (
    /** @type {unknown} */ (structuredClone(report.config))
  );
  const resolved = resolveConfig(input, { source: 'snapshot' });
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  return resolved.value;
}

/**
 * @param {KeyMap} keys
 * @param {Kind} kind
 * @param {string} key
 */
function slot(keys, kind, key) {
  const id = `${kind} ${key}`;
  let entry = keys.get(id);
  if (entry === undefined) {
    entry = { id, kind, key, ...groupOf(kind, key), warm: [], cold: [] };
    keys.set(id, entry);
  }
  return entry;
}

/**
 * Samples per key from the pass files, with the filters of the aggregator (08-REQ-02, 08-REQ-31,
 * 08-REQ-40) and cold samples counted per pass (08-REQ-41).
 * @param {PassEntry[][]} passes
 * @param {RunReport} report
 * @returns {KeyMap}
 */
function keysFromPasses(passes, report) {
  const cfg = configOf(report).config;
  const isSuccess = compileStatusMatcher(cfg.measure.successStatuses);
  const coldSamples = cfg.measure.coldSamples;
  const measured = new Set(
    report.runConditions.projects.filter((p) => p.role === 'measured').map((p) => p.name),
  );
  /** @type {KeyMap} */
  const keys = new Map();
  for (const entries of passes) {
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
  }
  return keys;
}

/**
 * Samples per key from report.json (a run with 1 pass writes no pass file): the kept samples,
 * cold samples from the cold block.
 * @param {RunReport} report
 * @param {string[]} notes
 * @returns {KeyMap}
 */
function keysFromReport(report, notes) {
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
        /** @type {{ samples?: { durations: number[], sampled: boolean }, cold?: { count: number, durations: number[], excluded: boolean } | null }} */ (
          raw
        );
      const all = [...(s.samples?.durations ?? [])];
      if (s.samples?.sampled === true) notes.push(`${kind} ${key}: samples are sampled`);
      const cold = s.cold?.durations ?? [];
      if (s.cold !== null && s.cold !== undefined && s.cold.count > cold.length) {
        notes.push(
          `${kind} ${key}: only ${String(cold.length)} of ${String(s.cold.count)} cold samples kept`,
        );
      }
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

/** @param {string} dir @returns {Run} */
function readRun(dir) {
  const base = resolve(dir);
  const parsed = parseRunReport(readFileSync(join(base, 'report.json'), 'utf8'), 'report.json');
  if (!parsed.ok) throw new Error(`${base}: ${JSON.stringify(parsed.issues)}`);
  const report = parsed.value;
  /** @type {{ label?: string, mode?: string, workers?: number, passes?: number, cpuLoad?: boolean }} */
  const meta = existsSync(join(base, 'meta.json'))
    ? JSON.parse(readFileSync(join(base, 'meta.json'), 'utf8'))
    : {};
  const passNumbers = readdirSync(base)
    .map((f) => /^pass-([1-9][0-9]*)\.json$/u.exec(f))
    .flatMap((m) => (m === null ? [] : [Number(m[1])]))
    .sort((a, b) => a - b);
  /** @type {string[]} */
  const notes = [];
  /** @type {PassEntry[][] | null} */
  const passes =
    passNumbers.length === 0
      ? null
      : passNumbers.map(
          (k) =>
            /** @type {{ entries: PassEntry[] }} */ (
              JSON.parse(readFileSync(join(base, `pass-${String(k)}.json`), 'utf8'))
            ).entries,
        );
  const keys = passes === null ? keysFromReport(report, notes) : keysFromPasses(passes, report);
  return {
    dir: base,
    label: meta.label ?? basename(base),
    mode: meta.mode ?? report.mode,
    workers: meta.workers ?? report.runConditions.workers,
    passes: meta.passes ?? report.passes.completed,
    cpuLoad: meta.cpuLoad === true,
    source: passes === null ? 'report' : 'pass-files',
    keys,
    report,
    // Each pass after the first starts with a pass boundary, like the reporter (08-REQ-41).
    entries:
      passes === null
        ? null
        : passes.flatMap((list, i) =>
            i === 0 ? list : [/** @type {PassEntry} */ (['p']), ...list],
          ),
    notes,
  };
}

// ---------------------------------------------------------------- baseline and scenarios

/** @param {string} name @param {KeyMap} keys @returns {Model} */
function modelOf(name, keys) {
  /** @type {Map<string, BaseKey>} */
  const out = new Map();
  for (const k of keys.values()) {
    out.set(k.id, {
      id: k.id,
      kind: k.kind,
      group: k.group,
      family: k.family,
      warm: sketchOf(k.warm),
      cold: sketchOf(k.cold),
    });
  }
  return { name, keys: out };
}

/**
 * The run's samples with the scenario applied: value × mul + add per key. Unchanged keys keep
 * their objects, so comparisons are cached per object.
 * @param {KeyMap} keys
 * @param {Scenario} scenario
 * @returns {KeyMap}
 */
function applyScenario(keys, scenario) {
  if (scenario.category === 'aa') return keys;
  /** @type {KeyMap} */
  const out = new Map();
  for (const [id, k] of keys) {
    const [mul, add] = scenario.scale(k);
    if (mul === 1 && add === 0) out.set(id, k);
    else {
      out.set(id, {
        ...k,
        warm: k.warm.map((v) => v * mul + add),
        cold: k.cold.map((v) => v * mul + add),
      });
    }
  }
  return out;
}

/** Samples of two passes combined (confirmation C1). @param {KeyMap} a @param {KeyMap} b */
function combine(a, b) {
  /** @type {KeyMap} */
  const out = new Map(a);
  for (const [id, k] of b) {
    const x = a.get(id);
    out.set(
      id,
      x === undefined ? k : { ...x, warm: [...x.warm, ...k.warm], cold: [...x.cold, ...k.cold] },
    );
  }
  return out;
}

/**
 * The drift scenarios (v6 point 0), with names of the group and the family they slow down chosen
 * from the baseline: the largest group (when there are several), the smallest other group, the
 * largest path family below half of the api keys.
 * @param {Model} model
 * @returns {Scenario[]}
 */
function driftScenarios(model) {
  const api = [...model.keys.values()].filter((k) => k.kind === 'api');
  /** @param {(k: BaseKey) => string} by */
  const counts = (by) => {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const k of api) m.set(by(k), (m.get(by(k)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  };
  const groups = counts((k) => k.group);
  const families = counts((k) => k.family).filter(([, n]) => n >= 2 && n < api.length / 2);
  /** @type {Scenario[]} */
  const list = [];
  /** @param {string} name @param {Scenario['scale']} scale */
  const drift = (name, scale) =>
    list.push({ name, category: 'drift', size: null, drift: name, injected: null, scale });
  for (const m of [1.3, 1.5, 2])
    drift(`all ×${String(m)}`, (k) => (k.kind === 'api' ? [m, 0] : [1, 0]));
  for (const a of [20, 50, 100])
    drift(`all +${String(a)} ms`, (k) => (k.kind === 'api' ? [1, a] : [1, 0]));
  const big = groups.length >= 2 ? groups[0] : undefined;
  if (big !== undefined) {
    for (const m of [1.5, 2]) {
      drift(`group ${big[0]} ×${String(m)}`, (k) =>
        k.kind === 'api' && k.group === big[0] ? [m, 0] : [1, 0],
      );
    }
  }
  const small =
    groups.length >= 2
      ? (groups.find(([g]) => g !== '(app)' && g !== big?.[0]) ?? groups.at(-1))
      : undefined;
  if (small !== undefined && small[0] !== big?.[0]) {
    drift(`small group ${small[0]} ×2`, (k) =>
      k.kind === 'api' && k.group === small[0] ? [2, 0] : [1, 0],
    );
  }
  const fam = families[0];
  if (fam !== undefined) {
    for (const m of [1.5, 2]) {
      drift(`family ${fam[0]} ×${String(m)}`, (k) =>
        k.kind === 'api' && k.family === fam[0] ? [m, 0] : [1, 0],
      );
    }
  }
  // "Most keys": a seeded 70 % of the api keys, chosen per key (independent of the key list).
  drift('speedup ×0.6 of ~70 %', (k) =>
    k.kind === 'api' && rng(`speedup ${k.id}`)() < 0.7 ? [0.6, 0] : [1, 0],
  );
  if ([...model.keys.values()].some((k) => k.kind === 'step')) {
    drift('steps ×1.5', (k) => (k.kind === 'step' ? [1.5, 0] : [1, 0]));
  }
  return list;
}

/**
 * One key slowed down by `size`, optionally on top of a drift scenario.
 * @param {string} id
 * @param {number} size
 * @param {Scenario | null} drift
 * @returns {Scenario}
 */
function injectScenario(id, size, drift) {
  return {
    name: drift === null ? `inject ×${String(size)}` : `${drift.name} + inject ×${String(size)}`,
    category: drift === null ? 'inject' : 'combo',
    size,
    drift: drift?.name ?? null,
    injected: id,
    scale: (k) => {
      const [mul, add] = drift === null ? [1, 0] : drift.scale(k);
      return k.id === id ? [mul * size, add * size] : [mul, add];
    },
  };
}

/** @type {Scenario} */
const AA = {
  name: 'A/A',
  category: 'aa',
  size: null,
  drift: null,
  injected: null,
  scale: () => [1, 0],
};

// ---------------------------------------------------------------- comparison (variant-free)

/** @type {WeakMap<Model, WeakMap<KeySamples, Cmp>>} */
const cmpCache = new WeakMap();

/**
 * Comparison of one key with its baseline: median path when both sides of the same temperature
 * have at least MIN_SAMPLES samples (warm first, then cold), single-sample path when the test side
 * has fewer and the baseline sketch of that temperature at least MIN_SAMPLES, else unguarded.
 * @param {BaseKey} base
 * @param {KeySamples} k
 * @returns {Cmp}
 */
function compareKey(base, k) {
  const nTest = k.warm.length + k.cold.length;
  const common = { id: k.id, kind: k.kind, group: k.group, family: k.family, nTest };
  /** @type {[number[], Sketch | null][]} */
  const temps = [
    [k.warm, base.warm],
    [k.cold, base.cold],
  ];
  for (const [test, sketch] of temps) {
    if (sketch !== null && Math.min(test.length, sketch.n) >= MIN_SAMPLES) {
      const p95 =
        test.length >= P.p95MinSamples && sketch.n >= P.p95MinSamples
          ? { b: sketchQ(sketch, 95), t: pct(test, 95) }
          : null;
      return {
        ...common,
        path: 'median',
        n: Math.min(test.length, sketch.n),
        medB: sketchQ(sketch, 50),
        medT: median(test),
        p90B: sketchQ(sketch, P.singleQuantile),
        p95,
        sketch,
        test,
      };
    }
  }
  for (const [test, sketch] of temps) {
    if (sketch !== null && test.length > 0 && sketch.n >= MIN_SAMPLES) {
      return {
        ...common,
        path: 'single',
        n: test.length,
        medB: sketchQ(sketch, 50),
        medT: median(test),
        p90B: sketchQ(sketch, P.singleQuantile),
        p95: null,
        sketch,
        test,
      };
    }
  }
  return {
    ...common,
    path: 'none',
    n: 0,
    medB: 0,
    medT: 0,
    p90B: 0,
    p95: null,
    sketch: null,
    test: [],
  };
}

/**
 * Comparisons of the keys present in both the baseline and the run (new keys are judged by
 * absolute limits only and are left out).
 * @param {Model} model
 * @param {KeyMap} keys
 * @returns {Cmp[]}
 */
function compareAll(model, keys) {
  let cache = cmpCache.get(model);
  if (cache === undefined) {
    cache = new WeakMap();
    cmpCache.set(model, cache);
  }
  /** @type {Cmp[]} */
  const out = [];
  for (const k of keys.values()) {
    const base = model.keys.get(k.id);
    if (base === undefined || k.warm.length + k.cold.length === 0) continue;
    let c = cache.get(k);
    if (c === undefined) {
      c = compareKey(base, k);
      cache.set(k, c);
    }
    out.push(c);
  }
  return out;
}

/** @type {WeakMap<Cmp, Float64Array>} */
const bootCache = new WeakMap();

/**
 * Sorted bootstrap ratios of medians (test resampled from its samples, baseline from its
 * 32-point sketch), seeded by the key and the samples, so the result does not depend on order.
 * @param {Cmp} c
 */
function bootstrap(c) {
  const hit = bootCache.get(c);
  if (hit !== undefined) return hit;
  const sketch = c.sketch;
  if (sketch === null) throw new Error('bootstrap without a sketch');
  const random = rng(`boot ${c.id} ${c.test.join(',')}`);
  const nB = sketch.n;
  const nT = c.test.length;
  const out = new Float64Array(BOOT);
  const b = new Float64Array(nB);
  const t = new Float64Array(nT);
  for (let i = 0; i < BOOT; i += 1) {
    for (let j = 0; j < nB; j += 1) b[j] = sketchQ(sketch, random() * 100);
    for (let j = 0; j < nT; j += 1) t[j] = c.test[Math.floor(random() * nT)] ?? 0;
    b.sort();
    t.sort();
    const mb = percentile(/** @type {number[]} */ (/** @type {unknown} */ (b)), 50) ?? 1;
    const mt = percentile(/** @type {number[]} */ (/** @type {unknown} */ (t)), 50) ?? 1;
    out[i] = mb > 0 ? mt / mb : 1;
  }
  out.sort();
  bootCache.set(c, out);
  return out;
}

/** One-sided p-value of "no slowdown beyond the factor": share of bootstrap ratios ≤ f. */
function pValue(/** @type {Cmp} */ c, /** @type {number} */ f) {
  const boot = bootstrap(c);
  let lo = 0;
  let hi = boot.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((boot[mid] ?? 0) <= f) lo = mid + 1;
    else hi = mid;
  }
  return (lo + 1) / (boot.length + 1);
}

// ---------------------------------------------------------------- factors

/**
 * Theil–Sen fit y ≈ a + b·x.
 * @param {[number, number][]} points
 */
function theilSen(points) {
  /** @type {number[]} */
  const slopes = [];
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const [xi, yi] = points[i] ?? [0, 0];
      const [xj, yj] = points[j] ?? [0, 0];
      if (xj !== xi) slopes.push((yj - yi) / (xj - xi));
    }
  }
  const b = slopes.length === 0 ? 1 : median(slopes);
  const a = median(points.map(([x, y]) => y - b * x));
  return { a, b };
}

/** @param {number} base */
function bucketOf(base) {
  return base < (P.buckets[0] ?? 50) ? 0 : base <= (P.buckets[1] ?? 500) ? 1 : 2;
}

/**
 * Whether a key feeds the factor: every key evaluated on both sides (median and single-sample
 * path, ratio of the medians of the same temperature), or with --factor-keys median only the
 * median-path keys.
 * @param {Cmp} c
 */
function feedsFactor(c) {
  return FACTOR_KEYS === 'median' ? c.path === 'median' : c.path !== 'none';
}

/**
 * Raw (unclamped) F1 factors: median ratio per kind (1 below minKindKeys) and per group with at
 * least minGroupKeys keys. Used by every variant for the guard and group suspicion.
 * @param {Cmp[]} cmps
 */
function rawFactors(cmps) {
  /** @type {Map<string, number>} */
  const kind = new Map();
  /** @type {Map<string, { factor: number, keys: number, kind: Kind }>} */
  const group = new Map();
  for (const k of /** @type {Kind[]} */ (['api', 'step'])) {
    const m = cmps.filter((c) => c.kind === k && feedsFactor(c));
    kind.set(k, m.length >= P.minKindKeys ? median(m.map((c) => c.medT / c.medB)) : 1);
    /** @type {Map<string, number[]>} */
    const by = new Map();
    for (const c of m) by.set(c.group, [...(by.get(c.group) ?? []), c.medT / c.medB]);
    for (const [g, r] of by) {
      if (r.length >= P.minGroupKeys)
        group.set(`${k} ${g}`, { factor: median(r), keys: r.length, kind: k });
    }
  }
  return { kind, group };
}

/**
 * Effective factor per key for a factor variant: the expected "now" of the key divided by its
 * baseline median. Keys that feed the factor (feedsFactor) define it; the others use the factor
 * of their group, bucket or fitted line.
 * @param {Cmp[]} cmps
 * @param {Variant} v
 * @returns {Map<string, number>}
 */
function keyFactors(cmps, v) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const k of /** @type {Kind[]} */ (['api', 'step'])) {
    const all = cmps.filter((c) => c.kind === k && c.path !== 'none');
    const m = all.filter(feedsFactor);
    const kindF = m.length >= P.minKindKeys ? median(m.map((c) => c.medT / c.medB)) : 1;
    /** @type {(c: Cmp) => number} */
    let f;
    if (v.factor === 'F3') {
      const kindFit =
        m.length >= P.minKindKeys ? theilSen(m.map((c) => [c.medB, c.medT])) : { a: 0, b: 1 };
      /** @type {Map<string, { a: number, b: number }>} */
      const fits = new Map();
      for (const g of new Set(m.map((c) => c.group))) {
        const pts = m.filter((c) => c.group === g);
        if (pts.length >= P.minGroupKeys) fits.set(g, theilSen(pts.map((c) => [c.medB, c.medT])));
      }
      f = (c) => {
        const fit = fits.get(c.group) ?? kindFit;
        // A fitted line below a quarter of the baseline is treated as ×0.25 (no negative times).
        return c.medB > 0 ? Math.max(0.25, (fit.a + fit.b * c.medB) / c.medB) : 1;
      };
    } else {
      /** @type {Map<string, number[]>} */
      const by = new Map();
      /** @param {Cmp} c */
      const slotOf = (c) => (v.factor === 'F1' ? c.group : String(bucketOf(c.medB)));
      for (const c of m) by.set(slotOf(c), [...(by.get(slotOf(c)) ?? []), c.medT / c.medB]);
      /** @type {Map<string, number>} */
      const factors = new Map();
      for (const [s, r] of by) if (r.length >= P.minGroupKeys) factors.set(s, median(r));
      f = (c) => factors.get(slotOf(c)) ?? kindF;
    }
    for (const c of all) out.set(c.id, v.clamp ? Math.max(1, f(c)) : f(c));
  }
  return out;
}

// ---------------------------------------------------------------- decisions

/** D1: required ratio for n samples. @param {number} n */
function required(n) {
  for (const [min, ratio] of P.table) if (n >= min) return ratio;
  return P.table.at(-1)?.[1] ?? 2;
}

/**
 * Suspect keys and groups of one pass for one variant.
 * @param {Cmp[]} cmps
 * @param {Variant} v
 * @returns {PassDecision}
 */
function decidePass(cmps, v) {
  const factors = keyFactors(cmps, v);
  /** @type {Set<string>} */
  const suspects = new Set();
  const tol = 1 + P.minTolerance;
  /** @type {{ c: Cmp, p: number }[]} */
  const tests = [];
  let evaluated = 0;
  for (const c of cmps) {
    if (c.path === 'none') continue;
    evaluated += 1;
    const f = factors.get(c.id) ?? 1;
    const now = c.medT / f;
    if (c.path === 'single') {
      if (now > c.p90B * tol && now - c.medB > MIN_MS) suspects.add(c.id);
      continue;
    }
    if (c.p95 !== null) {
      const t95 = c.p95.t / f;
      if (t95 / c.p95.b > tol && t95 - c.p95.b > MIN_MS) suspects.add(c.id);
    }
    const ratio = now / c.medB;
    if (now - c.medB <= MIN_MS) continue;
    if (v.decision === 'D1') {
      if (ratio > required(c.n)) suspects.add(c.id);
    } else if (ratio > tol) {
      tests.push({ c, p: pValue(c, f) });
    }
  }
  if (v.decision === 'D2' && tests.length > 0) {
    // Benjamini–Hochberg over all median-path keys of the pass (those below the tolerance or the
    // minimum in ms have p = 1).
    const m = cmps.filter((c) => c.path === 'median').length;
    const ordered = [...tests].sort((a, b) => a.p - b.p);
    let cut = -1;
    ordered.forEach((t, i) => {
      if (t.p <= ((i + 1) / m) * P.fdrQ) cut = i;
    });
    for (let i = 0; i <= cut; i += 1) suspects.add(ordered[i]?.c.id ?? '');
  }
  /** @type {Set<string>} */
  const groups = new Set();
  const raw = rawFactors(cmps);
  for (const [g, info] of raw.group) {
    const groupsInKind = [...raw.group.values()].filter((x) => x.kind === info.kind).length;
    const kindF = raw.kind.get(info.kind) ?? 1;
    if (groupsInKind >= 2 && kindF > 0 && info.factor / kindF > P.groupRatio) groups.add(g);
  }
  return { suspects, groups, evaluated };
}

/**
 * Whether failed keys cluster in one path family or one minority group (then the 20 % rule does
 * not apply: a regression in shared code).
 * @param {string[]} failed
 * @param {Cmp[]} cmps
 */
function clustered(failed, cmps) {
  const byId = new Map(cmps.map((c) => [c.id, c]));
  /** @param {(c: Cmp) => string} by */
  const top = (by) => {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const id of failed) {
      const c = byId.get(id);
      if (c !== undefined) m.set(by(c), (m.get(by(c)) ?? 0) + 1);
    }
    return [...m].sort((a, b) => b[1] - a[1])[0];
  };
  const fam = top((c) => c.family);
  if (fam !== undefined && fam[1] / failed.length >= P.clusterShare) return true;
  const grp = top((c) => `${c.kind} ${c.group}`);
  if (grp === undefined || grp[1] / failed.length < P.clusterShare) return false;
  // A group counts only against the other groups of its kind (steps have one group, so a slow
  // runner that slows all steps is not "clustered").
  const kind = grp[0].split(' ')[0];
  const evaluated = cmps.filter((c) => c.path !== 'none' && c.kind === kind);
  if (new Set(evaluated.map((c) => c.group)).size < 2) return false;
  const inGroup = evaluated.filter((c) => `${c.kind} ${c.group}` === grp[0]).length;
  return inGroup / evaluated.length < 0.5;
}

/**
 * Outcome of one run for one variant: main pass, confirmation when there are suspects, guard,
 * 20 % rule.
 * @param {Variant} v
 * @param {Cmp[]} main
 * @param {(() => { confirm: Cmp[], combined: Cmp[] }) | null} confirmation
 * @returns {RunOutcome}
 */
function decideRun(v, main, confirmation) {
  const first = decidePass(main, v);
  const hasSuspects = first.suspects.size > 0 || first.groups.size > 0;
  let keys = first.suspects;
  let groups = first.groups;
  if (hasSuspects && confirmation !== null) {
    const data = confirmation();
    const second = v.confirm === 'C1' ? decidePass(data.combined, v) : decidePass(data.confirm, v);
    keys = new Set([...first.suspects].filter((id) => second.suspects.has(id)));
    groups = new Set([...first.groups].filter((g) => second.groups.has(g)));
  }
  const raw = rawFactors(main);
  /** @type {RunOutcome['guard']} */
  let guard = 'none';
  for (const f of [...raw.kind.values(), ...[...raw.group.values()].map((g) => g.factor)]) {
    if (f >= P.guardFail) guard = 'fail';
    else if (f >= P.guardWarn && guard === 'none') guard = 'warn';
  }
  const failed = [...keys];
  const crowd =
    failed.length >= P.crowdMin &&
    failed.length >= P.crowdShare * first.evaluated &&
    !clustered(failed, main);
  const fail = guard === 'fail' || groups.size > 0 || (failed.length > 0 && !crowd);
  const unconfirmed = first.suspects.size + first.groups.size > keys.size + groups.size;
  return {
    outcome: fail ? 'fail' : guard === 'warn' || crowd || unconfirmed ? 'warn' : 'pass',
    confirmation: hasSuspects && confirmation !== null,
    failedKeys: crowd ? [] : failed,
    failedGroups: [...groups],
    suspects: [...first.suspects, ...first.groups],
    guard,
    crowd,
  };
}

/** @type {Variant[]} */
const VARIANTS = [];
for (const factor of /** @type {const} */ (['F1', 'F2', 'F3'])) {
  for (const clamp of [false, true]) {
    for (const decision of /** @type {const} */ (['D1', 'D2'])) {
      for (const confirm of /** @type {const} */ (['C1', 'C2'])) {
        VARIANTS.push({ factor, clamp, decision, confirm });
      }
    }
  }
}
/** @param {Variant} v */
function variantName(v) {
  return `${v.factor}${v.clamp ? '≥1' : ''} ${v.decision} ${v.confirm}`;
}

/**
 * Outcomes of one scenario for all variants.
 * @param {Model} model
 * @param {KeyMap} mainKeys
 * @param {KeyMap | null} confirmKeys
 * @param {Scenario} scenario
 */
function runScenario(model, mainKeys, confirmKeys, scenario) {
  const main = compareAll(model, applyScenario(mainKeys, scenario));
  /** @type {{ confirm: Cmp[], combined: Cmp[] } | null} */
  let memo = null;
  const confirmation =
    confirmKeys === null
      ? null
      : () => {
          if (memo === null) {
            const applied = applyScenario(confirmKeys, scenario);
            memo = {
              confirm: compareAll(model, applied),
              combined: compareAll(model, combine(applyScenario(mainKeys, scenario), applied)),
            };
          }
          return memo;
        };
  return { main, outcomes: VARIANTS.map((v) => decideRun(v, main, confirmation)) };
}

/** @param {number} n */
function nBucket(n) {
  return n >= 20 ? '20+' : n >= 6 ? '6-19' : n >= 3 ? '3-5' : '1-2';
}

// ---------------------------------------------------------------- 1.x engine

/** @type {LoadedThresholds} */
const MISSING = {
  api: {
    status: 'missing',
    kind: 'api',
    path: 'pw-perf-thresholds.json',
    envlessFileExists: false,
  },
  step: {
    status: 'missing',
    kind: 'step',
    path: 'pw-perf-thresholds.steps.json',
    envlessFileExists: false,
  },
};

/**
 * Pass entries with the scenario applied to the durations.
 * @param {PassEntry[]} entries
 * @param {Scenario} scenario
 * @returns {PassEntry[]}
 */
function scaleEntries(entries, scenario) {
  if (scenario.category === 'aa') return entries;
  return entries.map((e) => {
    if (e[0] === 'r' && e[2].duration !== null) {
      const [mul, add] = scenario.scale({
        id: `api ${e[1]}`,
        kind: 'api',
        ...groupOf('api', e[1]),
      });
      return mul === 1 && add === 0
        ? e
        : ['r', e[1], { ...e[2], duration: e[2].duration * mul + add }, e[3], e[4], e[5]];
    }
    if (e[0] === 's' && e[1].duration !== null) {
      const [mul, add] = scenario.scale({
        id: `step ${e[1].key}`,
        kind: 'step',
        ...groupOf('step', e[1].key),
      });
      return mul === 1 && add === 0 ? e : ['s', { ...e[1], duration: e[1].duration * mul + add }];
    }
    return e;
  });
}

/**
 * The 1.x evaluation of a run (its entries with a scenario) against thresholds files.
 * @param {Run} run
 * @param {PassEntry[]} entries
 * @param {LoadedThresholds} thresholds
 * @param {'test' | 'thresholds'} mode
 */
function legacyEvaluate(run, entries, thresholds, mode) {
  const resolved = configOf(run.report);
  const cfg = resolved.config;
  const measured = new Set(
    run.report.runConditions.projects.filter((p) => p.role === 'measured').map((p) => p.name),
  );
  const agg = new Aggregator({
    advanced: cfg.advanced,
    successStatuses: cfg.measure.successStatuses,
    errors: { statuses: cfg.checks.errors.statuses },
    measuredProjects: measured,
    evaluatedPercentile: cfg.checks.time.percentile.level,
    rawUrls: false,
    coldSamples: cfg.measure.coldSamples,
    minSamples: cfg.checks.time.median.minSamples,
  });
  replayEntries(agg, entries);
  const aggregates = agg.finalize();
  const evaluation = evaluate(aggregates, thresholds, cfg, {
    mode,
    env: run.report.env,
    fatalToolError: false,
    source: reportSource(run.report),
    startedAt: run.report.startedAt,
    passes: run.passes,
    workers: run.report.runConditions.workers,
  });
  return { resolved, aggregates, evaluation };
}

/** Thresholds derived from a run with the 1.x engine. @param {Run} run @returns {LoadedThresholds} */
function legacyDerive(run) {
  if (run.entries === null) throw new Error(`${run.dir}: the 1.x engine needs pass files`);
  const { resolved, aggregates, evaluation } = legacyEvaluate(
    run,
    run.entries,
    MISSING,
    'thresholds',
  );
  const report = buildRunReport({
    meta: run.report,
    config: resolved.snapshot,
    normalization: run.report.normalization,
    stepNormalization: run.report.stepNormalization,
    passes: { planned: run.passes, completed: run.passes, failed: [] },
    runConditions: run.report.runConditions,
    tests: run.report.tests,
    aggregates,
    evaluation,
    warnings: [...aggregates.issues, ...evaluation.warnings],
    toolErrors: [],
  });
  const derived = deriveThresholds(report, resolved.config, MISSING, {
    env: run.report.env,
    prune: false,
    toolVersion: 'simulation',
  });
  if (!derived.ok) throw new Error(JSON.stringify(derived.issues));
  /** @type {LoadedThresholds} */
  const loaded = { ...MISSING };
  for (const file of derived.value.files) {
    if (file.content !== null) {
      loaded[file.kind] = {
        status: 'loaded',
        kind: file.kind,
        path: 'simulated',
        file: file.content,
      };
    }
  }
  return loaded;
}

/**
 * @param {Run} run
 * @param {LoadedThresholds} files
 * @param {Scenario} scenario
 */
function legacyOutcome(run, files, scenario) {
  if (run.entries === null) throw new Error(`${run.dir}: the 1.x engine needs pass files`);
  const { evaluation } = legacyEvaluate(run, scaleEntries(run.entries, scenario), files, 'test');
  /** @type {string[]} */
  const failed = [];
  let evaluated = 0;
  for (const kind of /** @type {Kind[]} */ (['api', 'step'])) {
    for (const [key, e] of Object.entries(evaluation.perKey[kind])) {
      if (e.result !== 'not-evaluated') evaluated += 1;
      if (e.result === 'fail') failed.push(`${kind} ${key}`);
    }
  }
  return { fail: evaluation.status === 'failed', failed, evaluated };
}

// ---------------------------------------------------------------- 2.0 per-key tolerance

// The method specified after F4-pre (08 §8a, 09 §5.7): per-key tolerance learned from the spread
// of pass medians in the thresholds run, environment factor per kind, confirmation 3 of 3. The
// functions mirror the planned core/stats/log and core/stats/baseline (08, chapter 10) and use no
// Math.log, Math.exp or Math.pow (08-REQ-27).

/** 08-REQ-57 constants (P-13). */
const LN2 = 0.6931471805599453;
const LOG_FLOOR_MS = 1;
const ENV_FACTOR_MIN_KEYS = 5;
const SQRT_HALF = 0.7071067811865476;
const SQRT2 = 1.4142135623730951;

/** Preset values (10-REQ-23); z per preset. */
const METHOD = {
  z: { strict: 3.5, normal: 4, loose: 5 },
  minChangeFactor: 1.1,
  minChangeMs: 50,
  shrinkWeight: 4,
  frequentMinSamplesPerPass: 3,
  fallbackSpread: 0.2,
  approximateSpread: 0.1,
  confirmationPasses: 2,
  minSamples: 5,
};
const PRESETS = /** @type {const} */ (['strict', 'normal', 'loose']);
/** @typedef {'strict' | 'normal' | 'loose'} Preset */
const TOL_SIZES = [1.25, 1.5, 2, 3];

/** ln for finite x > 0 (08-REQ-49): x = r · 2^e, r in [√½, √2), 14-term atanh series. @param {number} x */
function ln(x) {
  if (!(x > 0) || !Number.isFinite(x)) throw new Error(`ln: ${String(x)}`);
  let r = x;
  let e = 0;
  while (r >= SQRT2) {
    r /= 2;
    e += 1;
  }
  while (r < SQRT_HALF) {
    r *= 2;
    e -= 1;
  }
  const u = (r - 1) / (r + 1);
  const u2 = u * u;
  let term = u;
  let sum = 0;
  for (let j = 0; j < 14; j += 1) {
    sum += term / (2 * j + 1);
    term *= u2;
  }
  return e * LN2 + 2 * sum;
}

/** exp for |x| ≤ 700 (08-REQ-49): x = k·LN2 + r, 20-term Horner scheme, × 2^k. @param {number} x */
function exp(x) {
  if (!(Math.abs(x) <= 700)) throw new Error(`exp: ${String(x)}`);
  const k = Math.round(x / LN2);
  const r = x - k * LN2;
  let s = 1;
  for (let j = 20; j >= 1; j -= 1) s = 1 + (r / j) * s;
  if (k > 0) for (let i = 0; i < k; i += 1) s *= 2;
  else for (let i = 0; i < -k; i += 1) s /= 2;
  return s;
}

/** L(x) = ln(max(x, LOG_FLOOR_MS)) (08-REQ-49). @param {number} ms */
function logMs(ms) {
  return ln(Math.max(ms, LOG_FLOOR_MS));
}

/** @param {number} x */
function round2(x) {
  return Math.round(x * 100) / 100 + 0;
}

/**
 * Per-pass data of one key (08-REQ-48): evaluated samples (sorted), their number and the pass
 * median rounded to 0.1 ms.
 * @typedef {{ kind: Kind, samples: number[], n: number, median: number }} PassKey
 */
/** @typedef {{ label: string, workers: number, keys: Map<string, PassKey> }} CleanPass */

/** @param {number[]} sortedSamples */
function passKeyMedian(sortedSamples) {
  return roundMs(percentile(sortedSamples, 50) ?? Number.NaN);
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
    const evaluated = k.warm.length >= METHOD.minSamples ? k.warm : [...k.warm, ...k.cold];
    if (evaluated.length === 0) continue;
    const samples = sorted(evaluated);
    out.set(k.id, { kind: k.kind, samples, n: samples.length, median: passKeyMedian(samples) });
  }
  return out;
}

/**
 * One clean pass: `<dir>` (a run with one pass, samples from report.json) or `<dir>#<k>` (pass k
 * of a run with pass files).
 * @param {string} spec
 * @returns {CleanPass}
 */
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
    if (report.passes.completed > 1)
      throw new Error(`${dir}: several passes, name one as <dir>#<k>`);
    return { label, workers, keys: passKeysOf(keysFromReport(report, [])) };
  }
  const file = join(dir, `pass-${String(pass)}.json`);
  const entries = /** @type {{ entries: PassEntry[] }} */ (JSON.parse(readFileSync(file, 'utf8')))
    .entries;
  return { label, workers, keys: passKeysOf(keysFromPasses([entries], report)) };
}

/**
 * Baseline of one key (08-REQ-50, 08-REQ-51).
 * @typedef {{ kind: Kind, center: number, passMedians: number[], seenInPasses: number,
 *   samples: number, class: 'frequent' | 'rare', spread: number | null }} KeyBaseline
 */
/**
 * Baseline of a set of passes with the derived tolerance per preset.
 * @typedef {{ keys: Map<string, KeyBaseline & { shrunk: number,
 *   tol: Record<Preset, { threshold: number, mdc: number }> }>,
 *   typical: Record<string, { value: number, keys: number }> }} TolBaseline
 */

/**
 * 08-REQ-50, 08-REQ-51.
 * @param {Kind} kind
 * @param {{ n: number, median: number, samples: number[] }[]} perPass passes with n ≥ 1, in order
 * @returns {KeyBaseline}
 */
function keyBaseline(kind, perPass) {
  const pooled = sorted(perPass.flatMap((p) => p.samples));
  const K = perPass.length;
  const samples = perPass.reduce((a, p) => a + p.n, 0);
  let spread = null;
  if (K >= 2) {
    const logs = perPass.map((p) => logMs(p.median));
    let sum = 0;
    for (const v of logs) sum += v;
    const mean = sum / K;
    let ss = 0;
    for (const v of logs) ss += (v - mean) * (v - mean);
    spread = roundRatio(Math.sqrt(ss / (K - 1)));
  }
  return {
    kind,
    center: roundMs(percentile(pooled, 50) ?? Number.NaN),
    passMedians: perPass.map((p) => p.median),
    seenInPasses: K,
    samples,
    class: samples >= METHOD.frequentMinSamplesPerPass * K ? 'frequent' : 'rare',
    spread,
  };
}

/** 08-REQ-52. @param {KeyBaseline[]} keys of one kind and class */
function typicalSpread(keys) {
  const values = sorted(
    keys.filter((k) => k.seenInPasses >= 3 && k.spread !== null).map((k) => k.spread ?? 0),
  );
  if (values.length === 0) return { value: METHOD.fallbackSpread, keys: 0 };
  return { value: roundRatio(percentile(values, 50) ?? Number.NaN), keys: values.length };
}

/** 08-REQ-53. @param {number | null} s @param {number} K @param {number} s0 */
function shrunkSpread(s, K, s0) {
  if (K === 1 || s === null) return s0;
  const nu = METHOD.shrinkWeight;
  return roundRatio(Math.sqrt(((K - 1) * s * s + nu * s0 * s0) / (K - 1 + nu)));
}

/** 08-REQ-54. @param {number} shrunk @param {number} K @param {number} z */
function tolerance(shrunk, K, z) {
  const threshold = roundRatio(
    Math.max(ln(METHOD.minChangeFactor), z * shrunk * Math.sqrt(1 + 1 / K)),
  );
  return {
    threshold,
    mdc: round2(exp(threshold)),
    usualRangePct: Math.round((exp(shrunk) - 1) * 100),
  };
}

/** 08-REQ-59. @param {number} z */
function approximateTolerance(z) {
  const threshold = roundRatio(Math.max(ln(METHOD.minChangeFactor), z * METHOD.approximateSpread));
  return { threshold, mdc: round2(exp(threshold)) };
}

/**
 * 08-REQ-55.
 * @param {{ median: number, center: number }[]} pairs
 */
function environmentFactor(pairs) {
  const d = sorted(pairs.map((p) => logMs(p.median) - logMs(p.center)));
  const medianLogRatio = d.length === 0 ? null : (percentile(d, 50) ?? null);
  const applied = pairs.length >= ENV_FACTOR_MIN_KEYS;
  const logFactor = applied ? roundRatio(Math.max(0, medianLogRatio ?? 0)) : 0;
  const factor = exp(logFactor);
  return {
    keys: pairs.length,
    medianLogRatio: medianLogRatio === null ? null : roundRatio(medianLogRatio),
    logFactor,
    factor,
    applied,
  };
}

/**
 * 08-REQ-56.
 * @param {number} m @param {number} c @param {number} t @param {number} logFactor
 */
function passExceedance(m, c, t, logFactor) {
  const F = exp(logFactor);
  const limit = ceilTo(F * Math.max(c * exp(t), c + METHOD.minChangeMs), 1);
  const normalized = roundMs(m / F);
  return {
    limit,
    exceeded: m > limit,
    normalized,
    ratio: round2(m / c),
    normalizedRatio: round2(normalized / c),
    logRatio: roundRatio(logMs(m) - logFactor - logMs(c)),
    deltaMs: roundMs(normalized - c),
  };
}

/** @param {KeyBaseline[]} list */
function typicalOf(list) {
  /** @type {Record<string, { value: number, keys: number }>} */
  const out = {};
  for (const kind of /** @type {Kind[]} */ (['api', 'step'])) {
    for (const cls of ['frequent', 'rare']) {
      out[`${kind} ${cls}`] = typicalSpread(list.filter((k) => k.kind === kind && k.class === cls));
    }
  }
  return out;
}

/**
 * Baseline of a list of passes (the thresholds run), with s′, t and MDC per preset.
 * @param {CleanPass[]} passes
 * @returns {TolBaseline}
 */
function tolBaseline(passes) {
  /** @type {Map<string, { kind: Kind, perPass: PassKey[] }>} */
  const byKey = new Map();
  for (const p of passes) {
    for (const [id, k] of p.keys) {
      const e = byKey.get(id) ?? { kind: k.kind, perPass: [] };
      e.perPass.push(k);
      byKey.set(id, e);
    }
  }
  /** @type {Map<string, KeyBaseline>} */
  const plain = new Map();
  for (const [id, e] of byKey) plain.set(id, keyBaseline(e.kind, e.perPass));
  const typical = typicalOf([...plain.values()]);
  /** @type {TolBaseline['keys']} */
  const keys = new Map();
  for (const [id, b] of plain) {
    const s0 = typical[`${b.kind} ${b.class}`]?.value ?? METHOD.fallbackSpread;
    const shrunk = shrunkSpread(b.spread, b.seenInPasses, s0);
    /** @type {Record<Preset, { threshold: number, mdc: number }>} */
    const tol = {
      strict: { threshold: 0, mdc: 0 },
      normal: { threshold: 0, mdc: 0 },
      loose: { threshold: 0, mdc: 0 },
    };
    for (const p of PRESETS) {
      const t = tolerance(shrunk, b.seenInPasses, METHOD.z[p]);
      tol[p] = { threshold: t.threshold, mdc: t.mdc };
    }
    keys.set(id, { ...b, shrunk, tol });
  }
  return { keys, typical };
}

/**
 * Evaluation of one pass against a baseline (09-REQ-43, 09-REQ-45): environment factor per kind
 * and the exceeded keys per preset. `inject` slows one key down (samples × k, 0.1 ms).
 * @param {TolBaseline} base
 * @param {CleanPass} pass
 * @param {{ id: string, k: number } | null} inject
 * @param {Set<string> | null} only keys to judge (null: all); the factor always uses all keys
 */
function evaluateTolPass(base, pass, inject, only) {
  /** @type {Map<string, number>} */
  const medians = new Map();
  /** @type {Record<string, { median: number, center: number }[]>} */
  const pairs = { api: [], step: [] };
  for (const [id, k] of pass.keys) {
    const b = base.keys.get(id);
    if (b === undefined) continue;
    const m =
      inject !== null && inject.id === id
        ? passKeyMedian(sorted(k.samples.map((v) => roundMs(v * inject.k))))
        : k.median;
    medians.set(id, m);
    pairs[k.kind]?.push({ median: m, center: b.center });
  }
  const env = {
    api: environmentFactor(pairs.api ?? []),
    step: environmentFactor(pairs.step ?? []),
  };
  /** @type {Record<Preset, Set<string>>} */
  const exceeded = { strict: new Set(), normal: new Set(), loose: new Set() };
  for (const [id, m] of medians) {
    if (only !== null && !only.has(id)) continue;
    const b = base.keys.get(id);
    if (b === undefined) continue;
    for (const p of PRESETS) {
      if (passExceedance(m, b.center, b.tol[p].threshold, env[b.kind].logFactor).exceeded) {
        exceeded[p].add(id);
      }
    }
  }
  return { env, exceeded };
}

/**
 * Outcome of a run with confirmation (09-REQ-49): exceeded sets of the main pass and of each
 * confirmation pass; a key missing in a confirmation pass is unresolved (09-REQ-51).
 * @param {Set<string>[]} sets main pass first
 * @param {Set<string>[]} present keys with samples per pass, main pass first
 * @param {number} confirmations 0, 1 or 2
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

/** @param {number[]} list */
function rangeOf(list) {
  return list.length === 0
    ? '—'
    : `×${round2(Math.min(...list)).toFixed(2)}–×${round2(Math.max(...list)).toFixed(2)}`;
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
  const maxC = confirmations;
  /** @typedef {{ fail: number, unresolved: number, need1: number, need2: number, exceededMain: number, keysJudged: number }} AaCount */
  /** @type {Record<Preset, AaCount[]>} index = number of confirmations */
  const aa = /** @type {Record<Preset, AaCount[]>} */ (
    Object.fromEntries(
      PRESETS.map((p) => [
        p,
        Array.from({ length: maxC + 1 }, () => ({
          fail: 0,
          unresolved: 0,
          need1: 0,
          need2: 0,
          exceededMain: 0,
          keysJudged: 0,
        })),
      ]),
    )
  );
  /** @type {Record<string, number[]>} */
  const factors = { api: [], step: [] };
  /** @type {Record<string, number[]>} */
  const medianLogRatios = { api: [], step: [] };
  /** detection[preset][confirmations][size][group] = [hit, trials]; group 'api frequent' … and '… c≥100' */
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
  for (const ev of evals) {
    const base = baseOf(ev.base);
    const idx = [ev.t, ...ev.conf];
    const ps = idx.map((i) => passes[i]).filter((p) => p !== undefined);
    const results = ps.map((p) => evaluateTolPass(base, p, null, null));
    for (const r of results) {
      for (const kind of ['api', 'step']) {
        const e = r.env[/** @type {Kind} */ (kind)];
        if (e.applied) factors[kind]?.push(e.factor);
        if (e.medianLogRatio !== null) medianLogRatios[kind]?.push(e.medianLogRatio);
      }
    }
    const present = ps.map((p) => new Set(p.keys.keys()));
    const judged = [...(ps[0]?.keys.keys() ?? [])].filter((id) => base.keys.has(id)).length;
    for (const p of PRESETS) {
      const sets = results.map((r) => r.exceeded[p]);
      for (let c = 0; c <= maxC; c += 1) {
        const o = confirmOutcome(sets, present, c);
        const a = aa[p][c];
        if (a === undefined) continue;
        a.keysJudged += judged;
        a.exceededMain += sets[0]?.size ?? 0;
        if (o.confirmed.size > 0) a.fail += 1;
        else if (o.unresolved.size > 0) a.unresolved += 1;
        if (o.passesRun >= 1) a.need1 += 1;
        if (o.passesRun >= 2) a.need2 += 1;
        if (c === maxC && p === 'normal') {
          for (const id of o.confirmed) {
            const b = base.keys.get(id);
            if (b !== undefined) {
              const g = `${b.kind} ${b.class}`;
              failedKeyKinds[g] = (failedKeyKinds[g] ?? 0) + 1;
            }
          }
        }
      }
    }
    if (ev.off !== 0) continue;
    // Detection: one key slowed down in every pass of the evaluation.
    const main = ps[0];
    if (main === undefined) continue;
    for (const id of main.keys.keys()) {
      const b = base.keys.get(id);
      if (b === undefined || !present.every((s) => s.has(id))) continue;
      for (const k of TOL_SIZES) {
        const inject = { id, k };
        const only = new Set([id]);
        const hits = ps.map((pp) => evaluateTolPass(base, pp, inject, only).exceeded);
        for (const p of PRESETS) {
          if (sets0Has(results[0]?.exceeded[p], id)) continue;
          for (let c = 0; c <= maxC; c += 1) {
            let hit = true;
            for (let j = 0; j <= c; j += 1) hit &&= hits[j]?.[p].has(id) ?? false;
            const group = `${b.kind} ${b.class}`;
            if (b.center * (k - 1) > METHOD.minChangeMs)
              addDet(`${p}|${String(c)}|${String(k)}|${group}`, hit);
            // The F4-pre filter and classes: baseline center ≥ 100 ms, api and step together.
            if (b.center >= 100) addDet(`${p}|${String(c)}|${String(k)}|${b.class} c≥100`, hit);
          }
        }
      }
    }
  }
  return {
    evals: evals.length,
    detEvals: evals.filter((e) => e.off === 0).length,
    aa,
    det,
    factors,
    medianLogRatios,
    failedKeyKinds,
  };
}

/** @param {Set<string> | undefined} set @param {string} id */
function sets0Has(set, id) {
  return set?.has(id) ?? false;
}

/**
 * MDC distribution of one baseline (08-REQ-54): median per kind and class, share of keys with
 * MDC ≤ ×2 (the coverage criterion after F4-pre).
 * @param {TolBaseline} base
 * @param {Preset} p
 */
function mdcSummary(base, p) {
  /** @type {Record<string, { keys: number, median: number, upTo2: number, k1: number }>} */
  const out = {};
  const all = [...base.keys.values()];
  for (const g of ['api frequent', 'api rare', 'step frequent', 'step rare', 'all']) {
    const list = all.filter((b) => g === 'all' || `${b.kind} ${b.class}` === g);
    const m = sorted(list.map((b) => b.tol[p].mdc));
    out[g] = {
      keys: m.length,
      median: m.length === 0 ? Number.NaN : round2(percentile(m, 50) ?? Number.NaN),
      upTo2: share(m.filter((x) => x <= 2).length, m.length),
      k1: list.filter((b) => b.seenInPasses === 1).length,
    };
  }
  return out;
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
  /** @type {CleanPass[]} */
  const passes = [0, 1, 2, 3, 4].map((i) => ({
    label: `golden#${String(i + 1)}`,
    workers: 1,
    keys: new Map(
      thr.flatMap(([id, ps]) => {
        const s = sorted(ps[i] ?? []);
        return s.length === 0
          ? []
          : [
              [
                id,
                {
                  kind: /** @type {Kind} */ ('api'),
                  samples: s,
                  n: s.length,
                  median: passKeyMedian(s),
                },
              ],
            ];
      }),
    ),
  }));
  const base = tolBaseline(passes);
  eq('s0 api frequent', base.typical['api frequent'], { value: 0.0257, keys: 3 });
  eq('s0 api rare', base.typical['api rare'], { value: 0.0813, keys: 3 });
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
  for (const [id, pm, c, K, n, cls, s, sp, t, mdc, range] of want) {
    const b = base.keys.get(id);
    if (b === undefined) {
      eq(`${id} present`, false, true);
      continue;
    }
    const tol = tolerance(b.shrunk, b.seenInPasses, METHOD.z.normal);
    eq(
      `08-AC-29 ${id} passMedians, center, K, samples, class, s, s′, t, MDC, range`,
      [
        b.passMedians,
        b.center,
        b.seenInPasses,
        b.samples,
        b.class,
        b.spread,
        b.shrunk,
        b.tol.normal.threshold,
        b.tol.normal.mdc,
        tol.usualRangePct,
      ],
      [pm, c, K, n, cls, s, sp, t, mdc, range],
    );
  }
  eq(
    'ln 1.1 floor binds no key',
    [...base.keys.values()].every((b) => b.tol.normal.threshold > roundRatio(ln(1.1))),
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
  /** @param {number} r */
  const runPass = (r) => {
    /** @type {CleanPass} */
    const p = { label: `run ${String(r + 1)}`, workers: 1, keys: new Map() };
    (runs[r] ?? []).forEach((v, i) => {
      if (v === null) return;
      const s = sorted(Array.isArray(v) ? v : [v]);
      p.keys.set(order[i] ?? '', {
        kind: 'api',
        samples: s,
        n: s.length,
        median: passKeyMedian(s),
      });
    });
    return p;
  };
  /** @type {[number, number, number | null, boolean][]} run: lnF, F(2), medianLogRatio (null: not checked), applied */
  const envWant = [
    [0.0708, 1.07, null, true],
    [0.0538, 1.06, null, true],
    [0, 1, -0.5978, true],
    [0.3365, 1.4, null, true],
    [0, 1, 0.5418, false],
  ];
  /** @type {Record<number, Record<string, Partial<ReturnType<typeof passExceedance>>>>} */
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
    const pass = runPass(r);
    const pairs = [...pass.keys].map(([id, k]) => ({
      median: k.median,
      center: base.keys.get(id)?.center ?? Number.NaN,
    }));
    const env = environmentFactor(pairs);
    const [lnF, F2, mlr, applied] = envWant[r] ?? [0, 0, null, false];
    eq(
      `08-AC-30 run ${String(r + 1)} lnF, F, applied`,
      [env.logFactor, round2(env.factor), env.applied],
      [lnF, F2, applied],
    );
    if (mlr !== null) eq(`08-AC-30 run ${String(r + 1)} median d`, env.medianLogRatio, mlr);
    for (const [id, w] of Object.entries(keyWant[r] ?? {})) {
      const b = base.keys.get(id);
      const k = pass.keys.get(id);
      if (b === undefined || k === undefined) continue;
      const got = passExceedance(k.median, b.center, b.tol.normal.threshold, env.logFactor);
      const picked = Object.fromEntries(
        Object.keys(w).map((f) => [f, got[/** @type {keyof typeof got} */ (f)]]),
      );
      eq(`08-AC-30 run ${String(r + 1)} ${id}`, picked, w);
    }
  }
  // run 3 without the clamp: F ×0.55, customers m′ 854.5 and exceeded
  {
    const pass = runPass(2);
    const d = sorted(
      [...pass.keys].map(([id, k]) => logMs(k.median) - logMs(base.keys.get(id)?.center ?? 1)),
    );
    const lnF = roundRatio(percentile(d, 50) ?? 0);
    const b = base.keys.get('customers');
    if (b !== undefined) {
      const got = passExceedance(470, b.center, b.tol.normal.threshold, lnF);
      eq(
        '08-AC-30 run 3 without clamp: F, customers m′, exceeded',
        [round2(exp(lnF)), got.normalized, got.exceeded],
        [0.55, 854.5, true],
      );
    }
  }
  // 10-REQ-32 / 08-REQ-59: approximate baseline
  const ta = approximateTolerance(METHOD.z.normal);
  eq('08-REQ-59 normal t_a, MDC', [ta.threshold, ta.mdc], [0.4, 1.49]);
  eq(
    '08-REQ-59 MDC strict / normal / loose',
    PRESETS.map((p) => approximateTolerance(METHOD.z[p]).mdc),
    [1.42, 1.49, 1.65],
  );
  eq('10-REQ-32 c 500 L_eff', passExceedance(0, 500, ta.threshold, 0).limit, 746);
  eq('10-REQ-32 c 180 L_eff', passExceedance(0, 180, ta.threshold, 0).limit, 268.6);
  return { lines, bad };
}

/**
 * The per-key tolerance simulation (08 §8a, 09 §5.7) on clean passes, as markdown.
 * @param {CleanPass[]} all
 */
function toleranceSimulation(all) {
  /** @type {Map<number, CleanPass[]>} */
  const byWorkers = new Map();
  for (const p of all) byWorkers.set(p.workers, [...(byWorkers.get(p.workers) ?? []), p]);
  const md = [];
  const line = (/** @type {string[]} */ cells) => `| ${cells.join(' | ')} |`;
  md.push('# simulate-v2: per-key tolerance (2.0, 08 §8a, 09 §5.7)');
  md.push('');
  md.push(
    `Clean passes: ${[...byWorkers].map(([w, l]) => `${String(l.length)} × ${String(w)} worker(s) (${l.map((p) => p.label).join(', ')})`).join('; ')}. Preset values (10-REQ-23): z strict ${String(METHOD.z.strict)} / normal ${String(METHOD.z.normal)} / loose ${String(METHOD.z.loose)}, minChangeFactor ${String(METHOD.minChangeFactor)}, minChangeMs ${String(METHOD.minChangeMs)}, ν ${String(METHOD.shrinkWeight)}, class boundary ${String(METHOD.frequentMinSamplesPerPass)}, fallbackSpread ${String(METHOD.fallbackSpread)}, minSamples ${String(METHOD.minSamples)}.`,
  );
  md.push('');
  md.push(
    'Cross-validation: each evaluation takes a main pass, the next 1–2 passes as confirmation passes and a baseline (thresholds run) of further passes; A/A = no change. "fail" = some key exceeded in the main pass and in every confirmation pass (confirmed, exit code 2); "unresolved" = no confirmed key, but an exceeded key had no samples in a confirmation pass (09-REQ-51, exit code 3). Detection: one key slowed down (samples × k) in every pass; counted when exceeded in the main pass and in every confirmation pass; keys exceeded in the main pass without the slowdown are skipped; keys where c · (k − 1) > 50 ms. Columns "c≥100" use the F4-pre filter and classes (baseline center ≥ 100 ms, api and step keys together), for comparison with f4-campaign.md.',
  );
  /** @type {Record<string, unknown>} */
  const summary = {};
  const plans = [
    { workers: 3, baselinePasses: 5, confirmations: 2, step: 3 },
    { workers: 1, baselinePasses: 3, confirmations: 1, step: 1 },
  ];
  for (const plan of plans) {
    const passes = byWorkers.get(plan.workers);
    if (passes === undefined || passes.length < plan.baselinePasses + 1 + plan.confirmations)
      continue;
    const cv = crossValidate(passes, plan.baselinePasses, plan.confirmations, plan.step);
    summary[`${String(plan.workers)} workers`] = cv;
    md.push('');
    md.push(
      `## ${String(plan.workers)} worker(s): baseline ${String(plan.baselinePasses)} passes, test 1 pass, up to ${String(plan.confirmations)} confirmation pass(es)`,
    );
    md.push('');
    md.push(`Evaluations: ${String(cv.evals)} (detection on ${String(cv.detEvals)}).`);
    md.push('');
    md.push('### A/A');
    md.push('');
    md.push(
      line([
        'preset (z)',
        'confirmations',
        'fail',
        'unresolved (code 3)',
        'fail or unresolved',
        'needs confirmation pass 1',
        'needs pass 2',
        'exceeded keys in main pass / run',
        'share of judged keys',
      ]),
    );
    md.push(line(Array(9).fill('---')));
    for (const p of PRESETS) {
      for (let c = 0; c <= plan.confirmations; c += 1) {
        const a = cv.aa[p][c];
        if (a === undefined) continue;
        const [lo, hi] = wilson(a.fail, cv.evals);
        md.push(
          line([
            `${p} (${String(METHOD.z[p])})`,
            String(c),
            `${percent(share(a.fail, cv.evals))} (${String(a.fail)}/${String(cv.evals)}; ${percent(lo ?? Number.NaN)}–${percent(hi ?? Number.NaN)})`,
            percent(share(a.unresolved, cv.evals)),
            percent(share(a.fail + a.unresolved, cv.evals)),
            c >= 1 ? percent(share(a.need1, cv.evals)) : '—',
            c >= 2 ? percent(share(a.need2, cv.evals)) : '—',
            (a.exceededMain / cv.evals).toFixed(1),
            percent(share(a.exceededMain, a.keysJudged)),
          ]),
        );
      }
    }
    md.push('');
    md.push(
      `Confirmed false alarms by class (normal, ${String(plan.confirmations)} confirmations): ${
        Object.entries(cv.failedKeyKinds)
          .map(([g, k]) => `${g} ${String(k)}`)
          .join(', ') || 'none'
      }.`,
    );
    md.push('');
    md.push(
      `Environment factor F over all evaluated passes: api ${rangeOf(cv.factors.api ?? [])}, step ${rangeOf(cv.factors.step ?? [])}; median d before the clamp: api ${rangeOf((cv.medianLogRatios.api ?? []).map((x) => exp(x)))}, step ${rangeOf((cv.medianLogRatios.step ?? []).map((x) => exp(x)))} (as ×).`,
    );
    md.push('');
    md.push('### Detection (one slowed key, exceeded in every pass)');
    md.push('');
    const groups = ['api frequent', 'api rare', 'step frequent', 'step rare'];
    md.push(
      line([
        'preset (z)',
        'confirmations',
        'size',
        ...groups,
        'frequent c≥100 (api + step)',
        'rare c≥100 (api + step)',
      ]),
    );
    md.push(line(Array(9).fill('---')));
    for (const p of PRESETS) {
      for (let c = 0; c <= plan.confirmations; c += 1) {
        for (const k of TOL_SIZES) {
          const cell = (/** @type {string} */ g) => {
            const d = cv.det[`${p}|${String(c)}|${String(k)}|${g}`];
            return d === undefined || d[1] === 0
              ? '—'
              : `${percent(d[0] / d[1])} (${String(d[1])})`;
          };
          md.push(
            line([
              `${p} (${String(METHOD.z[p])})`,
              String(c),
              `×${String(k)}`,
              ...groups.map(cell),
              cell('frequent c≥100'),
              cell('rare c≥100'),
            ]),
          );
        }
      }
    }
  }
  // MDC distribution
  const three = byWorkers.get(3);
  const one = byWorkers.get(1);
  /** @type {[string, CleanPass[]][]} */
  const mdcBases = [];
  if (three !== undefined && three.length >= 6)
    mdcBases.push([
      `3 workers, ${three
        .slice(1, 6)
        .map((p) => p.label)
        .join(', ')}`,
      three.slice(1, 6),
    ]);
  if (one !== undefined && one.length >= 3)
    mdcBases.push([`1 worker, ${one.map((p) => p.label).join(', ')}`, one]);
  /** @type {Record<string, unknown>} */
  const mdcOut = {};
  for (const [name, list] of mdcBases) {
    const base = tolBaseline(list);
    md.push('');
    md.push(`## Minimal detectable change (baseline ${name})`);
    md.push('');
    md.push(
      `Typical spread s0: ${Object.entries(base.typical)
        .map(([g, v]) => `${g} ${v.value.toFixed(4)} (${String(v.keys)} keys)`)
        .join(', ')}.`,
    );
    md.push('');
    md.push(line(['preset (z)', 'group', 'keys', 'of them K = 1', 'median MDC', 'MDC ≤ ×2']));
    md.push(line(Array(6).fill('---')));
    for (const p of PRESETS) {
      const s = mdcSummary(base, p);
      mdcOut[`${name} ${p}`] = s;
      for (const [g, v] of Object.entries(s)) {
        md.push(
          line([
            `${p} (${String(METHOD.z[p])})`,
            g,
            String(v.keys),
            String(v.k1),
            `×${v.median.toFixed(2)}`,
            percent(v.upTo2),
          ]),
        );
      }
    }
  }
  // Runs with another worker count than the baseline (real drift; 16g.3)
  const six = byWorkers.get(6);
  if (six !== undefined && three !== undefined && three.length >= 6 && six.length >= 1) {
    const base = tolBaseline(three.slice(1, 6));
    md.push('');
    md.push(
      `## ${String(six.length)} pass(es) with 6 workers against a 3-worker baseline (not A/A)`,
    );
    md.push('');
    const res = six.map((p) => evaluateTolPass(base, p, null, null));
    for (const p of PRESETS) {
      const sets = res.map((r) => r.exceeded[p]);
      const inAll = [...(sets[0] ?? [])].filter((id) => sets.every((s) => s.has(id)));
      md.push(
        `- ${p}: exceeded ${sets.map((s) => String(s.size)).join(' / ')} keys (${six.map((x) => x.label).join(' / ')}), in all ${String(six.length)}: ${String(inAll.length)}`,
      );
    }
    md.push(
      `- F: ${res.map((r, i) => `${six[i]?.label ?? ''} api ×${round2(r.env.api.factor).toFixed(2)}, step ×${round2(r.env.step.factor).toFixed(2)}`).join('; ')}`,
    );
  }
  // Go / no-go
  const cv3 = /** @type {ReturnType<typeof crossValidate> | undefined} */ (summary['3 workers']);
  if (cv3 !== undefined && three !== undefined && three.length >= 6) {
    const base = tolBaseline(three.slice(1, 6));
    md.push('');
    md.push('## Go / no-go (3 workers, 2 confirmations)');
    md.push('');
    md.push(
      `Criteria (GO): A/A runs failing ≤ ${percent(GO.falseAlarm)}; ×1.5 on frequent api keys detected in ≥ ${percent(GO.detect50)}; confirmation pass in < ${percent(GO.confirmation)} of A/A runs; keys with MDC ≤ ×2 ≥ ${percent(GO.coverage)} (corrected coverage criterion, f4-campaign.md).`,
    );
    md.push('');
    md.push(
      line([
        'preset (z)',
        'A/A fail',
        'fail or unresolved',
        '×1.5 api frequent',
        'confirmation pass 1',
        'MDC ≤ ×2 (all keys)',
        'go',
      ]),
    );
    md.push(line(Array(7).fill('---')));
    for (const p of PRESETS) {
      const a = cv3.aa[p][2];
      if (a === undefined) continue;
      const fa = share(a.fail, cv3.evals);
      const fu = share(a.fail + a.unresolved, cv3.evals);
      const d = cv3.det[`${p}|2|1.5|api frequent`];
      const det = d === undefined ? Number.NaN : share(d[0], d[1]);
      const conf = share(a.need1, cv3.evals);
      const cov = mdcSummary(base, p).all?.upTo2 ?? Number.NaN;
      const ok = [
        fa <= GO.falseAlarm,
        det >= GO.detect50,
        conf < GO.confirmation,
        cov >= GO.coverage,
      ];
      const mark = (/** @type {number} */ x, /** @type {boolean | undefined} */ good) =>
        `${percent(x)} ${good === true ? '✓' : '✗'}`;
      md.push(
        line([
          `${p} (${String(METHOD.z[p])})`,
          mark(fa, ok[0]),
          percent(fu),
          mark(det, ok[1]),
          mark(conf, ok[2]),
          mark(cov, ok[3]),
          ok.every(Boolean) ? 'go' : 'no-go',
        ]),
      );
    }
  }
  return { md, summary, mdc: mdcOut };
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
}
if (values.baseline !== undefined) legacySimulation();

// ---------------------------------------------------------------- the simulation (F1–F3, D1–D2, C1–C2, 1.x)

/** The variant simulation of the original plan and the 1.x engine (--baseline, --test). */
function legacySimulation() {
  if (values.baseline === undefined) return;
  const baseline = readRun(values.baseline);
  const tests = (values.test ?? []).map(readRun);
  const model = modelOf(`baseline ${baseline.label}`, baseline.keys);
  const isAA = (/** @type {Run} */ r) => r.workers === baseline.workers && !r.cpuLoad;
  const aaRuns = tests.filter(isAA);
  const driftRuns = tests.filter((r) => !isAA(r));
  const drifts = driftScenarios(model);

  /**
   * Deterministic confirmation partner: the next run of the same list, cyclically, skipping
   * `exclude`.
   * @param {Run[]} list
   * @param {number} i
   * @param {Set<number>} [exclude]
   */
  function partner(list, i, exclude = new Set()) {
    for (let d = 1; d < list.length; d += 1) {
      const j = (i + d) % list.length;
      if (j !== i && !exclude.has(j)) return list[j] ?? null;
    }
    return null;
  }

  /** Keys of a run that can carry an injected regression (evaluated in its A/A comparison). */
  function injectable(/** @type {Model} */ m, /** @type {Run} */ run) {
    const ids = compareAll(m, run.keys)
      .filter((c) => c.path !== 'none')
      .map((c) => c.id)
      .sort();
    if (MAX_INJECT <= 0 || ids.length <= MAX_INJECT) return ids;
    return ids
      .map((id) => ({ id, r: rng(`inject ${run.label} ${id}`)() }))
      .sort((a, b) => a.r - b.r)
      .slice(0, MAX_INJECT)
      .map((x) => x.id)
      .sort();
  }

  /**
   * Per variant: counters over scenarios.
   * @typedef {{ runs: number, fail: number, warn: number, confirmation: number, guardFail: number }} OutcomeCount
   * @typedef {{ trials: number, detected: number, flagged: number }} Detection
   */
  /** @returns {OutcomeCount} */
  const outcomeCount = () => ({ runs: 0, fail: 0, warn: 0, confirmation: 0, guardFail: 0 });
  /** @returns {Detection} */
  const detection = () => ({ trials: 0, detected: 0, flagged: 0 });

  const perVariant = VARIANTS.map((v) => ({
    variant: variantName(v),
    aa: outcomeCount(),
    /** @type {string[]} */
    aaFailedKeys: [],
    pairs: outcomeCount(),
    /** @type {number[][]} pair outcome (1 = false alarm) per [baseline run][test run] */
    pairMatrix: aaRuns.map(() => aaRuns.map(() => -1)),
    /** @type {Record<string, Detection>} */
    inject: Object.fromEntries(SIZES.map((s) => [String(s), detection()])),
    /** @type {Record<string, Record<string, Detection>>} */
    injectByN: Object.fromEntries(
      SIZES.map((s) => [String(s), Object.fromEntries(N_BUCKETS.map((b) => [b, detection()]))]),
    ),
    /** @type {Record<string, Detection>} keys where (size − 1) × baseline median > min ms */
    injectAbove: Object.fromEntries(SIZES.map((s) => [String(s), detection()])),
    /** @type {Record<string, Detection>} the same, keys with ≥ P.frequentN test samples */
    injectAboveFrequent: Object.fromEntries(SIZES.map((s) => [String(s), detection()])),
    /** @type {Record<string, OutcomeCount>} */
    drift: Object.fromEntries(drifts.map((d) => [d.name, outcomeCount()])),
    /** @type {Record<string, Detection>} */
    combo: {},
    /** @type {Record<string, string>} */
    realDrift: {},
  }));

  /** @param {OutcomeCount} c @param {RunOutcome} o */
  function count(c, o) {
    c.runs += 1;
    if (o.outcome === 'fail') c.fail += 1;
    if (o.outcome === 'fail' && o.guard === 'fail') c.guardFail += 1;
    if (o.outcome === 'warn') c.warn += 1;
    if (o.confirmation) c.confirmation += 1;
  }

  /** @param {Detection} d @param {RunOutcome} o @param {Cmp | undefined} c */
  function detect(d, o, c) {
    d.trials += 1;
    const id = c?.id ?? '';
    if (o.suspects.includes(id) || o.suspects.includes(`${c?.kind ?? ''} ${c?.group ?? ''}`))
      d.flagged += 1;
    if (
      o.outcome === 'fail' &&
      (o.failedKeys.includes(id) || o.failedGroups.includes(`${c?.kind ?? ''} ${c?.group ?? ''}`))
    ) {
      d.detected += 1;
    }
  }

  /** Coverage and A/A diagnostics. */
  const coverage = { median: 0, single: 0, none: 0, runs: 0 };
  /** @type {Record<Kind, number[]>} */
  const aaKindFactors = { api: [], step: [] };
  /** @type {Record<string, number[]>} */
  const aaGroupFactors = {};
  /** @type {number[]} */
  const aaResidual = [];

  const combos = drifts.filter((d) =>
    ['all ×1.5', 'all +50 ms', 'speedup ×0.6 of ~70 %'].includes(d.name),
  );
  const COMBO_SIZES = [1.5, 2];
  const COMBO_KEYS = 10;

  aaRuns.forEach((run, i) => {
    const confirm = partner(aaRuns, i)?.keys ?? null;
    // A/A
    const aa = runScenario(model, run.keys, confirm, AA);
    for (const c of aa.main) {
      if (c.path === 'median') coverage.median += 1;
      else if (c.path === 'single') coverage.single += 1;
      else coverage.none += 1;
    }
    coverage.runs += 1;
    const raw = rawFactors(aa.main);
    for (const [k, f] of raw.kind) aaKindFactors[/** @type {Kind} */ (k)].push(f);
    for (const [g, info] of raw.group) (aaGroupFactors[g] ??= []).push(info.factor);
    const f1 = keyFactors(aa.main, { factor: 'F1', clamp: false, decision: 'D1', confirm: 'C1' });
    for (const c of aa.main)
      if (c.path === 'median') aaResidual.push(c.medT / c.medB / (f1.get(c.id) ?? 1));
    aa.outcomes.forEach((o, vi) => {
      const pv = perVariant[vi];
      if (pv === undefined) return;
      count(pv.aa, o);
      if (o.outcome === 'fail')
        pv.aaFailedKeys.push(
          `${run.label}: ${[...o.failedKeys, ...o.failedGroups].join(', ') || o.guard}`,
        );
    });
    // Injected regressions.
    const byId = new Map(aa.main.map((c) => [c.id, c]));
    const ids = injectable(model, run);
    for (const size of SIZES) {
      for (const id of ids) {
        const res = runScenario(model, run.keys, confirm, injectScenario(id, size, null));
        const c = byId.get(id);
        res.outcomes.forEach((o, vi) => {
          const pv = perVariant[vi];
          if (pv === undefined) return;
          detect(pv.inject[String(size)] ?? detection(), o, c);
          const bucket = pv.injectByN[String(size)]?.[nBucket(c?.nTest ?? 0)];
          if (bucket !== undefined) detect(bucket, o, c);
          if (c !== undefined && (size - 1) * c.medB > MIN_MS) {
            detect(pv.injectAbove[String(size)] ?? detection(), o, c);
            if (c.nTest >= P.frequentN)
              detect(pv.injectAboveFrequent[String(size)] ?? detection(), o, c);
          }
        });
      }
    }
    // Drift.
    for (const d of drifts) {
      const res = runScenario(model, run.keys, confirm, d);
      res.outcomes.forEach((o, vi) => {
        const c = perVariant[vi]?.drift[d.name];
        if (c !== undefined) count(c, o);
      });
    }
    // Drift + one injected regression (a seeded subset of the api keys).
    const apiIds = ids.filter((id) => id.startsWith('api ')).slice(0, COMBO_KEYS);
    for (const d of combos) {
      for (const size of COMBO_SIZES) {
        for (const id of apiIds) {
          const sc = injectScenario(id, size, d);
          const res = runScenario(model, run.keys, confirm, sc);
          res.outcomes.forEach((o, vi) => {
            const pv = perVariant[vi];
            if (pv === undefined) return;
            detect((pv.combo[sc.name] ??= detection()), o, byId.get(id));
          });
        }
      }
    }
  });

  // Real-drift runs: A/A against the baseline, confirmed by the next run with the same conditions.
  driftRuns.forEach((run) => {
    const same = driftRuns.filter((r) => r.workers === run.workers && r.cpuLoad === run.cpuLoad);
    const confirm = partner(same, same.indexOf(run))?.keys ?? null;
    const res = runScenario(model, run.keys, confirm, AA);
    const raw = rawFactors(res.main);
    res.outcomes.forEach((o, vi) => {
      const pv = perVariant[vi];
      if (pv === undefined) return;
      pv.realDrift[run.label] =
        `${o.outcome}${o.outcome === 'fail' ? ` (${o.guard === 'fail' ? 'guard' : `${String(o.failedKeys.length + o.failedGroups.length)} keys/groups`})` : ''}`;
    });
    run.notes.push(
      `real drift: api factor ×${(raw.kind.get('api') ?? 1).toFixed(2)}, step factor ×${(raw.kind.get('step') ?? 1).toFixed(2)}`,
    );
  });

  // Pairs: every A/A test run as a pseudo-baseline for every other.
  const pairModels = aaRuns.map((r) => modelOf(`pseudo ${r.label}`, r.keys));
  const pairCoverage = { median: 0, single: 0, none: 0 };
  aaRuns.forEach((_base, bi) => {
    const m = pairModels[bi];
    if (m === undefined) return;
    aaRuns.forEach((run, ti) => {
      if (ti === bi) return;
      const confirm = partner(aaRuns, ti, new Set([bi]))?.keys ?? null;
      const res = runScenario(m, run.keys, confirm, AA);
      for (const c of res.main) pairCoverage[c.path] += 1;
      res.outcomes.forEach((o, vi) => {
        const pv = perVariant[vi];
        if (pv === undefined) return;
        count(pv.pairs, o);
        const row = pv.pairMatrix[bi];
        if (row !== undefined) row[ti] = o.outcome === 'fail' ? 1 : 0;
      });
    });
  });

  /**
   * 95 % interval of the pair false-alarm rate by a cluster bootstrap over runs (pairs share runs,
   * so they are not independent).
   * @param {number[][]} matrix
   * @param {string} seedText
   */
  function pairInterval(matrix, seedText) {
    const r = matrix.length;
    if (r < 3) return [Number.NaN, Number.NaN];
    const random = rng(seedText);
    /** @type {number[]} */
    const rates = [];
    for (let b = 0; b < 1000; b += 1) {
      const pick = Array.from({ length: r }, () => Math.floor(random() * r));
      let k = 0;
      let n = 0;
      for (const i of pick) {
        for (const j of pick) {
          const v = matrix[i]?.[j] ?? -1;
          if (i !== j && v >= 0) {
            k += v;
            n += 1;
          }
        }
      }
      if (n > 0) rates.push(k / n);
    }
    return [pct(rates, 2.5), pct(rates, 97.5)];
  }

  // 1.x engine.
  /** @type {null | { runs: OutcomeCount, pairs: OutcomeCount, failedKeys: string[], inject: Record<string, Detection>, injectAbove: Record<string, Detection>, drift: Record<string, OutcomeCount> }} */
  let legacy = null;
  if (values['legacy-baseline'] !== undefined && (values['legacy-test'] ?? []).length > 0) {
    const lBase = readRun(values['legacy-baseline']);
    const lTests = (values['legacy-test'] ?? []).map(readRun);
    const files = legacyDerive(lBase);
    const lModel = modelOf('legacy', lBase.keys);
    legacy = {
      runs: outcomeCount(),
      pairs: outcomeCount(),
      failedKeys: [],
      inject: Object.fromEntries(SIZES.map((s) => [String(s), detection()])),
      injectAbove: Object.fromEntries(SIZES.map((s) => [String(s), detection()])),
      drift: Object.fromEntries(drifts.map((d) => [d.name, outcomeCount()])),
    };
    /** @param {OutcomeCount} c @param {boolean} fail */
    const tally = (c, fail) => {
      c.runs += 1;
      if (fail) c.fail += 1;
    };
    for (const run of lTests) {
      const o = legacyOutcome(run, files, AA);
      tally(legacy.runs, o.fail);
      if (o.fail) legacy.failedKeys.push(`${run.label}: ${o.failed.join(', ')}`);
      for (const size of SIZES) {
        const lById = new Map(compareAll(lModel, run.keys).map((c) => [c.id, c]));
        for (const id of injectable(lModel, run)) {
          const r = legacyOutcome(run, files, injectScenario(id, size, null));
          const c = lById.get(id);
          const above = c !== undefined && (size - 1) * c.medB > MIN_MS;
          for (const d of [
            legacy.inject[String(size)],
            above ? legacy.injectAbove[String(size)] : undefined,
          ]) {
            if (d === undefined) continue;
            d.trials += 1;
            if (r.failed.includes(id)) d.flagged += 1;
            if (r.fail && r.failed.includes(id)) d.detected += 1;
          }
        }
      }
      for (const d of drifts) {
        const c = legacy.drift[d.name];
        if (c !== undefined) tally(c, legacyOutcome(run, files, d).fail);
      }
    }
    for (const b of lTests) {
      const bFiles = legacyDerive(b);
      for (const run of lTests)
        if (run !== b) tally(legacy.pairs, legacyOutcome(run, bFiles, AA).fail);
    }
  }

  // ---------------------------------------------------------------- output

  const covTotal = coverage.median + coverage.single + coverage.none;
  const covMedian = share(coverage.median, covTotal);
  const pairTotal = pairCoverage.median + pairCoverage.single + pairCoverage.none;
  /** @param {Detection | undefined} d */
  const rate = (d) => (d === undefined ? Number.NaN : share(d.detected, d.trials));
  /**
   * Detection of +50 % on keys called often (test n ≥ P.frequentN) whose +50 % is above the minimum
   * in ms (a smaller change is no regression by definition).
   * @param {(typeof perVariant)[number]} pv
   */
  const detect50frequent = (pv) => rate(pv.injectAboveFrequent['1.5']);

  const rows = perVariant.map((pv) => {
    const fa = share(pv.aa.fail, pv.aa.runs);
    const ci = wilson(pv.aa.fail, pv.aa.runs);
    const pairFa = share(pv.pairs.fail, pv.pairs.runs);
    const pairCi = pairInterval(pv.pairMatrix, `pairs ${pv.variant}`);
    const conf = share(pv.aa.confirmation, pv.aa.runs);
    const d50f = detect50frequent(pv);
    const go = {
      falseAlarm: fa <= GO.falseAlarm,
      // null: no often-called key whose +50 % exceeds the minimum in ms (not assessable).
      detect50: Number.isNaN(d50f) ? null : d50f >= GO.detect50,
      confirmation: conf < GO.confirmation,
      coverage: covMedian >= GO.coverage,
    };
    return {
      variant: pv.variant,
      aaRuns: pv.aa.runs,
      falseAlarm: fa,
      falseAlarmCi: ci,
      warn: share(pv.aa.warn, pv.aa.runs),
      confirmation: conf,
      pairs: pv.pairs.runs,
      pairFalseAlarm: pairFa,
      pairFalseAlarmCi: pairCi,
      detection: Object.fromEntries(SIZES.map((s) => [String(s), rate(pv.inject[String(s)])])),
      detectionAboveMinMs: Object.fromEntries(
        SIZES.map((s) => [String(s), rate(pv.injectAbove[String(s)])]),
      ),
      flagged: Object.fromEntries(
        SIZES.map((s) => {
          const d = pv.inject[String(s)];
          return [String(s), d === undefined ? Number.NaN : share(d.flagged, d.trials)];
        }),
      ),
      detectionByN: Object.fromEntries(
        SIZES.map((s) => [
          String(s),
          Object.fromEntries(N_BUCKETS.map((b) => [b, rate(pv.injectByN[String(s)]?.[b])])),
        ]),
      ),
      detection50Frequent: d50f,
      drift: Object.fromEntries(
        Object.entries(pv.drift).map(([k, c]) => [
          k,
          {
            fail: share(c.fail, c.runs),
            guardFail: share(c.guardFail, c.runs),
            warn: share(c.warn, c.runs),
          },
        ]),
      ),
      combo: Object.fromEntries(Object.entries(pv.combo).map(([k, d]) => [k, rate(d)])),
      realDrift: pv.realDrift,
      aaFailures: pv.aaFailedKeys,
      go,
      goAll: Object.values(go).every((ok) => ok !== false),
    };
  });

  /** @param {number[]} list */
  const spread = (list) =>
    list.length === 0
      ? '—'
      : `min ${Math.min(...list).toFixed(2)} · median ${median(list).toFixed(2)} · max ${Math.max(...list).toFixed(2)}`;

  const result = {
    parameters: {
      ...P,
      seed: SEED,
      bootstrap: BOOT,
      minSamples: MIN_SAMPLES,
      minMs: MIN_MS,
      maxInjectKeys: MAX_INJECT,
    },
    inputs: {
      baseline: {
        label: baseline.label,
        workers: baseline.workers,
        passes: baseline.passes,
        source: baseline.source,
        keys: baseline.keys.size,
      },
      aaRuns: aaRuns.map((r) => ({
        label: r.label,
        workers: r.workers,
        passes: r.passes,
        source: r.source,
        keys: r.keys.size,
        notes: r.notes,
      })),
      realDriftRuns: driftRuns.map((r) => ({
        label: r.label,
        workers: r.workers,
        cpuLoad: r.cpuLoad,
        notes: r.notes,
      })),
      driftScenarios: drifts.map((d) => d.name),
    },
    coverage: {
      baselineVsTest: {
        median: covMedian,
        single: share(coverage.single, covTotal),
        unguarded: share(coverage.none, covTotal),
        keysPerRun: coverage.runs === 0 ? 0 : covTotal / coverage.runs,
      },
      pairs: {
        median: share(pairCoverage.median, pairTotal),
        single: share(pairCoverage.single, pairTotal),
        unguarded: share(pairCoverage.none, pairTotal),
      },
    },
    aaDiagnostics: {
      kindFactor: { api: aaKindFactors.api, step: aaKindFactors.step },
      groupFactor: aaGroupFactors,
      residualRatio:
        aaResidual.length === 0
          ? null
          : {
              p50: pct(aaResidual, 50),
              p90: pct(aaResidual, 90),
              p95: pct(aaResidual, 95),
              p99: pct(aaResidual, 99),
              max: Math.max(...aaResidual),
            },
    },
    variants: rows,
    legacy:
      legacy === null
        ? null
        : {
            runs: legacy.runs.runs,
            falseAlarm: share(legacy.runs.fail, legacy.runs.runs),
            falseAlarmCi: wilson(legacy.runs.fail, legacy.runs.runs),
            pairs: legacy.pairs.runs,
            pairFalseAlarm: share(legacy.pairs.fail, legacy.pairs.runs),
            failures: legacy.failedKeys,
            detection: Object.fromEntries(
              SIZES.map((s) => [String(s), rate(legacy?.inject[String(s)])]),
            ),
            detectionAboveMinMs: Object.fromEntries(
              SIZES.map((s) => [String(s), rate(legacy?.injectAbove[String(s)])]),
            ),
            drift: Object.fromEntries(
              Object.entries(legacy.drift).map(([k, c]) => [k, share(c.fail, c.runs)]),
            ),
          },
  };

  /** @param {string[]} cells */
  const line = (cells) => `| ${cells.join(' | ')} |`;
  /** @param {number[]} ci */
  const interval = (ci) => `${percent(ci[0] ?? Number.NaN)}–${percent(ci[1] ?? Number.NaN)}`;

  const md = [];
  md.push('# simulate-v2');
  md.push('');
  md.push(
    `Baseline ${baseline.label} (${String(baseline.workers)} workers, ${String(baseline.passes)} passes, ${String(baseline.keys.size)} keys); ${String(aaRuns.length)} A/A test runs, ${String(driftRuns.length)} real-drift runs; seed ${String(SEED)}, bootstrap ${String(BOOT)}, min samples ${String(MIN_SAMPLES)}, min ${String(MIN_MS)} ms.`,
  );
  md.push('');
  md.push(
    `Coverage (baseline vs test, ${result.coverage.baselineVsTest.keysPerRun.toFixed(1)} keys per run): median ${percent(covMedian)}, single-sample only ${percent(result.coverage.baselineVsTest.single)}, unguarded ${percent(result.coverage.baselineVsTest.unguarded)}. Pairs: median ${percent(result.coverage.pairs.median)}, single ${percent(result.coverage.pairs.single)}, unguarded ${percent(result.coverage.pairs.unguarded)}.`,
  );
  md.push(
    `A/A factor api: ${spread(aaKindFactors.api)}; step: ${spread(aaKindFactors.step)}. Residual ratio after F1 (median-path keys): ${result.aaDiagnostics.residualRatio === null ? '—' : `p50 ${result.aaDiagnostics.residualRatio.p50.toFixed(2)}, p90 ${result.aaDiagnostics.residualRatio.p90.toFixed(2)}, p99 ${result.aaDiagnostics.residualRatio.p99.toFixed(2)}, max ${result.aaDiagnostics.residualRatio.max.toFixed(2)}`}.`,
  );
  md.push('');
  md.push('## Variants');
  md.push('');
  md.push(
    line([
      'variant',
      'A/A false alarm (95 % CI)',
      'pairs false alarm (95 % CI)',
      'confirm',
      '+10 %',
      '+25 %',
      '+50 %',
      '×2',
      '+50 % often',
      'go',
    ]),
  );
  md.push(line(Array.from({ length: 10 }, () => '---')));
  for (const r of rows) {
    md.push(
      line([
        r.variant,
        `${percent(r.falseAlarm)} (${interval(r.falseAlarmCi)})`,
        `${percent(r.pairFalseAlarm)} (${interval(r.pairFalseAlarmCi)})`,
        percent(r.confirmation),
        ...SIZES.map(
          (s) =>
            `${percent(r.detection[String(s)] ?? Number.NaN)} · ${percent(r.detectionAboveMinMs[String(s)] ?? Number.NaN)}`,
        ),
        percent(r.detection50Frequent),
        r.goAll ? 'go' : 'no-go',
      ]),
    );
  }
  if (legacy !== null && result.legacy !== null) {
    md.push(
      line([
        '1.x engine',
        `${percent(result.legacy.falseAlarm)} (${interval(result.legacy.falseAlarmCi)})`,
        `${percent(result.legacy.pairFalseAlarm)} (n ${String(result.legacy.pairs)})`,
        '—',
        ...SIZES.map(
          (s) =>
            `${percent(result.legacy?.detection[String(s)] ?? Number.NaN)} · ${percent(result.legacy?.detectionAboveMinMs[String(s)] ?? Number.NaN)}`,
        ),
        '—',
        '—',
      ]),
    );
  }
  md.push('');
  md.push(
    `Detection = run fails on the slowed key (or its group), "all · above min ms" (only keys whose injected change exceeds ${String(MIN_MS)} ms); "+50 % often" = keys with ≥ ${String(P.frequentN)} test samples, above min ms (${String(perVariant[0]?.injectAboveFrequent['1.5']?.trials ?? 0)} trials). Trials per size: ${String(perVariant[0]?.inject['1.5']?.trials ?? 0)} (+50 % above min ms: ${String(perVariant[0]?.injectAbove['1.5']?.trials ?? 0)}).`,
  );
  md.push('');
  md.push('## Drift (fail share, of it by the guard, / warn share of runs)');
  md.push('');
  md.push(line(['variant', ...drifts.map((d) => d.name)]));
  md.push(line(['---', ...drifts.map(() => '---')]));
  for (const r of rows) {
    md.push(
      line([
        r.variant,
        ...drifts.map(
          (d) =>
            `${percent(r.drift[d.name]?.fail ?? Number.NaN)} (g ${percent(r.drift[d.name]?.guardFail ?? Number.NaN)}) / ${percent(r.drift[d.name]?.warn ?? Number.NaN)}`,
        ),
      ]),
    );
  }
  if (result.legacy !== null) {
    md.push(
      line([
        '1.x engine (fail)',
        ...drifts.map((d) => percent(result.legacy?.drift[d.name] ?? Number.NaN)),
      ]),
    );
  }
  md.push('');
  const comboNames = Object.keys(perVariant[0]?.combo ?? {});
  if (comboNames.length > 0) {
    md.push('## Drift + one slowed key (detection)');
    md.push('');
    md.push(line(['variant', ...comboNames]));
    md.push(line(['---', ...comboNames.map(() => '---')]));
    for (const r of rows)
      md.push(line([r.variant, ...comboNames.map((n) => percent(r.combo[n] ?? Number.NaN))]));
    md.push('');
  }
  if (driftRuns.length > 0) {
    md.push('## Real-drift runs (outcome)');
    md.push('');
    md.push(line(['variant', ...driftRuns.map((r) => r.label)]));
    md.push(line(['---', ...driftRuns.map(() => '---')]));
    for (const r of rows)
      md.push(line([r.variant, ...driftRuns.map((d) => r.realDrift[d.label] ?? '—')]));
    md.push('');
    for (const r of driftRuns) md.push(`- ${r.label}: ${r.notes.join('; ')}`);
    md.push('');
  }
  md.push('## Go/no-go (v6 point 0)');
  md.push('');
  md.push(
    `Criteria: A/A false-alarm runs ≤ ${percent(GO.falseAlarm)}, +50 % on often-called keys detected in ≥ ${percent(GO.detect50)}, confirmation pass in < ${percent(GO.confirmation)} of A/A runs, coverage by median ≥ ${percent(GO.coverage)} (now ${percent(covMedian)}).`,
  );
  const passing = rows.filter((r) => r.goAll).map((r) => r.variant);
  md.push(
    passing.length === 0
      ? 'No variant meets all assessable criteria on this data.'
      : `Meeting all assessable criteria: ${passing.join(', ')}.`,
  );
  for (const r of rows) {
    const misses = Object.entries(r.go)
      .filter(([, ok]) => ok !== true)
      .map(([k, ok]) => (ok === null ? `${k} (not assessable)` : k));
    if (misses.length > 0) md.push(`- ${r.variant}: ${misses.join(', ')}`);
  }
  const allNotes = [baseline, ...aaRuns].flatMap((r) => r.notes.map((n) => `${r.label}: ${n}`));
  if (allNotes.length > 0) {
    md.push('');
    md.push(`Input notes: ${String(allNotes.length)} (see JSON).`);
  }

  if (values.out !== undefined) writeFileSync(values.out, `${JSON.stringify(result, null, 2)}\n`);
  if (values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${md.join('\n')}\n`);
}
