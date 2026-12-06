// thresholds-diff.md: the diff of every thresholds file for a PR description or a CI artifact
// (10-REQ-19).
import {
  LISTED_CATEGORIES,
  diffCountsText,
  diffMarker,
  diffValuesText,
  migrationText,
  sensitivityText,
  skippedReasonText,
  typicalSpreadText,
  workersChangeText,
} from '../types/index.ts';
import type { ThresholdsDiff } from './types.ts';

/** Table cell text: "|" and line breaks would break the table. */
function cell(text: string): string {
  return text.replace(/\\/gu, '\\\\').replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ');
}

/** A key as inline code; a key with a backtick is written as plain escaped text. */
function code(key: string): string {
  return key.includes('`') ? cell(key) : `\`${cell(key)}\``;
}

/**
 * 10-REQ-19: Markdown for thresholds-diff.md; pure. One section per thresholds file (`paths[i]`
 * is the path of `diffs[i]`): status, category counters, a table of every change with the values
 * before and after (no row limit), and a line for every expired muting (10-REQ-21).
 */
export function formatThresholdsDiffMarkdown(diffs: ThresholdsDiff[], paths: string[]): string {
  const lines: string[] = ['# Thresholds diff'];
  diffs.forEach((diff, i) => {
    const path = paths[i] ?? `${diff.kind} thresholds`;
    lines.push(
      '',
      `## ${cell(path)} (${diff.fileStatus === 'not-written' ? 'not written' : diff.fileStatus})`,
      '',
      diffCountsText(diff),
    );
    // Typical spread and sensitivity of the file (10-REQ-28, 10-REQ-29).
    const extra = [
      migrationText(diff),
      workersChangeText(diff),
      typicalSpreadText(diff),
      sensitivityText(diff),
    ].filter((line): line is string => line !== null);
    if (extra.length > 0) lines.push('', ...extra);
    lines.push(...migratedDetails(diff));
    const listed = diff.keys.filter((k) => LISTED_CATEGORIES.has(k.category));
    if (listed.length > 0) {
      lines.push('', '| | Key | Before | After |', '|---|---|---|---|');
      for (const k of listed) {
        const before = diffValuesText(k, 'before', ' · ');
        const after = diffValuesText(k, 'after', ' · ');
        lines.push(`| ${diffMarker(k)} | ${code(k.key)} | ${cell(before)} | ${cell(after)} |`);
      }
    }
    // Every skipped key with its reason, no limit (10-REQ-19, 10-D-21).
    const skipped = diff.keys.filter((k) => k.category === 'skipped' && k.samples !== undefined);
    if (skipped.length > 0) {
      lines.push('', 'Skipped (no entry derived):', '');
      for (const k of skipped) {
        if (k.samples !== undefined)
          lines.push(`- ${code(k.key)}: ${skippedReasonText(diff.kind, k.samples)}`);
      }
    }
    const expired = diff.keys.filter((k) => k.muted?.expired === true);
    if (expired.length > 0) {
      lines.push('');
      for (const k of expired) {
        lines.push(`- ${code(k.key)} muted (expired ${k.muted?.until ?? ''})`);
      }
    }
    const large = listed.filter((k) => k.changes.some((c) => c.large === true)).length;
    if (large > 0) {
      lines.push(
        '',
        `Entries marked with ! have a usual time that grew by more than the warning step; check that they do not accept a regression.`,
      );
    }
    lines.push(...multimodalDetails(diff));
  });
  return `${lines.join('\n')}\n`;
}

function msText(value: number | null): string {
  return value === null ? '—' : `${String(value)} ms`;
}

/**
 * Steps with several groups of pass medians in a collapsed section (10-REQ-36): the pass medians
 * in pass order and the alarm limit at environment factor 1 from t_m.
 */
function multimodalDetails(diff: ThresholdsDiff): string[] {
  const list = diff.multimodal ?? [];
  if (list.length === 0) return [];
  const lines = [
    '',
    '<details>',
    `<summary>Steps with several usual times (${String(list.length)})</summary>`,
    '',
    '| Step | Pass medians (ms) | Limit at ×1.00 |',
    '|---|---|---|',
  ];
  for (const e of list) {
    lines.push(`| ${code(e.key)} | ${e.passMedians.map(String).join(', ')} | ${msText(e.limit)} |`);
  }
  lines.push('', '</details>');
  return lines;
}

/**
 * Every migrated entry in a collapsed section (10-REQ-33): the 1.x median limit, the approximate
 * center and the new usual time and limit with the usual range, to compare old and new values.
 */
function migratedDetails(diff: ThresholdsDiff): string[] {
  const migrated = diff.keys.filter((k) => k.category === 'migrated');
  if (migrated.length === 0) return [];
  const lines = [
    '',
    '<details>',
    `<summary>${String(migrated.length)} migrated from 1.x</summary>`,
    '',
    '| Key | 1.x median limit | Approximate usual time | Now | Usual range |',
    '|---|---|---|---|---|',
  ];
  for (const k of migrated) {
    const after = k.legacy?.after;
    const now =
      after === undefined ? '' : `usually ${msText(after.center)}, limit ${msText(after.limit)}`;
    const range = after === undefined ? '' : `±${String(after.range)}%`;
    lines.push(
      `| ${code(k.key)} | ${msText(k.legacy?.median ?? null)} | ${msText(k.legacy?.approximateCenter ?? null)} | ${now} | ${range} |`,
    );
  }
  lines.push('', '</details>');
  return lines;
}
