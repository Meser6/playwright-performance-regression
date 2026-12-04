// Sensitivity presets of thresholds.preset (D-41, 10-REQ-23): the values of the internal options
// that sit between the schema defaults and the user's config (03-REQ-04, 03-REQ-24). `normal`
// equals the schema defaults; the values of strict and loose come from the "x-preset" keywords
// of the schema (generated). Pure.
import { isRecord } from '../schema/dsl.ts';
import { PRESET_VALUES } from './generated/defaults.ts';

export type SensitivityPreset = 'strict' | 'normal' | 'loose';

export const PRESETS: readonly SensitivityPreset[] = ['strict', 'normal', 'loose'];

/** The preset named in a config input, or `normal` when it is missing or not a preset name. */
export function presetOf(input: unknown): SensitivityPreset {
  const thresholds = isRecord(input) ? input.thresholds : undefined;
  const preset = isRecord(thresholds) ? thresholds.preset : undefined;
  return PRESETS.includes(preset as SensitivityPreset) ? (preset as SensitivityPreset) : 'normal';
}

/** The values the preset sets, as a partial config to merge over the defaults. */
export function presetLayer(preset: SensitivityPreset): Record<string, unknown> {
  const layer: Record<string, unknown> = {};
  if (preset === 'normal') return layer;
  for (const [path, value] of Object.entries(PRESET_VALUES[preset])) {
    const names = path.split('.');
    let node = layer;
    for (const name of names.slice(0, -1)) {
      node[name] ??= {};
      node = node[name] as Record<string, unknown>;
    }
    node[names.at(-1) as string] = value;
  }
  return layer;
}
