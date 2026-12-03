// Margin presets of thresholds.preset (D-41, 10-REQ-23): the defaults of checks.*.margin that
// sit between the schema defaults and the user's config (03-REQ-04, 03-REQ-24). `normal` equals
// the schema defaults, so it changes nothing. Pure.
import { isRecord } from '../schema/dsl.ts';
import type { MethodSettings } from '../stats/baseline.ts';

export type MarginPreset = 'strict' | 'normal' | 'loose';

export const MARGIN_PRESETS: readonly MarginPreset[] = ['strict', 'normal', 'loose'];

interface PresetValues {
  relative: number;
  minMs: number;
  smallSampleRelative: number;
  p99Relative: number;
  apdexAbsolute: number;
  apdexSmallSampleAbsolute: number;
  factor: number;
}

const VALUES: Readonly<Record<MarginPreset, PresetValues>> = {
  strict: {
    relative: 0.25,
    minMs: 50,
    smallSampleRelative: 0.5,
    p99Relative: 0.1,
    apdexAbsolute: 0.03,
    apdexSmallSampleAbsolute: 0.06,
    factor: 1.25,
  },
  normal: {
    relative: 0.4,
    minMs: 100,
    smallSampleRelative: 0.8,
    p99Relative: 0.2,
    apdexAbsolute: 0.05,
    apdexSmallSampleAbsolute: 0.1,
    factor: 1.5,
  },
  loose: {
    relative: 0.6,
    minMs: 200,
    smallSampleRelative: 1.2,
    p99Relative: 0.35,
    apdexAbsolute: 0.08,
    apdexSmallSampleAbsolute: 0.15,
    factor: 2,
  },
};

/** The preset named in a config input, or `normal` when it is missing or not a preset name. */
export function presetOf(input: unknown): MarginPreset {
  const thresholds = isRecord(input) ? input.thresholds : undefined;
  const preset = isRecord(thresholds) ? thresholds.preset : undefined;
  return MARGIN_PRESETS.includes(preset as MarginPreset) ? (preset as MarginPreset) : 'normal';
}

/** The margin fields the preset sets, as a partial config to merge over the defaults. */
export function presetLayer(preset: MarginPreset): Record<string, unknown> {
  const v = VALUES[preset];
  const time = { relative: v.relative, minMs: v.minMs, smallSampleRelative: v.smallSampleRelative };
  return {
    checks: {
      time: {
        median: { margin: time },
        percentile: { margin: { ...time } },
        p99: { margin: { relative: v.p99Relative } },
      },
      slowShare: {
        apdex: {
          margin: { absolute: v.apdexAbsolute, smallSampleAbsolute: v.apdexSmallSampleAbsolute },
        },
        wilson: { margin: { factor: v.factor } },
      },
      errors: { margin: { factor: v.factor } },
      // The nonSuccess margin follows the errors margin (03-REQ-30).
      nonSuccess: { margin: { factor: v.factor } },
    },
  };
}

/**
 * Values of the per-key tolerance method after thresholds.preset (10-REQ-23; 08, chapter 8a):
 * working values from F4-pre, calibrated in F4. Only z differs between the presets. The config
 * options thresholds.method.* and their snapshot in the report come with the options of 2.0.0
 * (03-REQ-33, D-63); until then the evaluation and the derivation read them from here.
 */
export function methodSettings(preset: MarginPreset): MethodSettings {
  return {
    z: METHOD_Z[preset],
    minChangeFactor: 1.1,
    minChangeMs: 50,
    shrinkWeight: 4,
    frequentMinSamplesPerPass: 3,
    fallbackSpread: 0.2,
    approximateSpread: 0.1,
    environmentWarnFactor: 1.3,
    lowSensitivityFactor: 2,
    lowSensitivityShare: 0.5,
    confirmationPasses: 2,
    minSamples: 5,
  };
}

const METHOD_Z: Readonly<Record<MarginPreset, number>> = { strict: 3.5, normal: 4, loose: 5 };

/**
 * thresholds.hysteresis.spread (10-REQ-18, 10-REQ-28): relative change of the shrunk spread and
 * of the typical spread an entry or a file keeps through. The same in every preset; an option
 * with the options of 2.0.0 (03-REQ-33).
 */
export const HYSTERESIS_SPREAD = 0.25;
