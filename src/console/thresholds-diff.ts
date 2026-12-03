// Console output of the thresholds diff (10, chapter 9.1). Pure: the caller passes the display
// paths, the terminal width and the color decision, and prints the text.
import { diffChange, diffFileText, diffSentence, sortedChanges } from '../core/describe/index.ts';
import {
  diffMarker,
  migrationText,
  sensitivityText,
  skippedReasonText,
  workersChangeText,
} from '../core/types/index.ts';
import type { KeyDiff, ThresholdsDiff } from '../core/types/index.ts';
import { table, wrapLine } from './box.ts';
import { painter } from './color.ts';
import type { ColorStyle } from './color.ts';
import { plural } from './text.ts';

export interface ThresholdsDiffOptions {
  /** Path of each thresholds file as shown, parallel to the diffs. */
  paths: string[];
  /** Terminal columns; 120 without a terminal (09-REQ-22). */
  width: number;
  /** ANSI colors: see colorEnabled (09-REQ-22, 04-REQ-44). */
  color: boolean;
  /** Pruning was on (PW_PERF_PRUNE=1): unseen entries left in the file are locked ones. */
  prune: boolean;
  /** Absolute path of thresholds-diff.md (10, chapter 9.1), or null when it was not written. */
  diffPath: string | null;
  /**
   * The files are in the temporary folder of the wizard's check (PW_PERF_THRESHOLDS_DIR,
   * 04-REQ-58): nothing to commit (10, chapter 9.1).
   */
  temporary?: boolean;
  /**
   * The run selects a subset of the tests in the Playwright arguments (04-REQ-35): PW_PERF_PRUNE
   * would be ignored, so the unseen line does not advise it (10, chapter 9.1).
   */
  subset?: boolean;
  /** TERM=dumb: tables with `+`, `-`, `|` (09-REQ-27); false by default. */
  ascii?: boolean;
}

/** At most this many change rows per file; the rest is in thresholds-diff.md (10, chapter 9.1). */
export const MAX_DIFF_ROWS = 10;
/** Minimum width of the key column (09-REQ-22). */
export const MIN_KEY_WIDTH = 30;
/** At most this many skipped keys per file; all are in thresholds-diff.md (10-D-21). */
export const MAX_SKIPPED_ROWS = 5;

type Style = Extract<ColorStyle, 'red' | 'yellow' | 'green'>;

const MARKER_STYLE: Record<string, Style> = {
  '+': 'green',
  '-': 'red',
  '↑': 'yellow',
  '↓': 'green',
  '±': 'yellow',
};

/** Color of a change marker; a large change ("↑!") is red (10, chapter 9.1). */
function markerStyle(marker: string): Style {
  if (marker.length > 1) return 'red';
  return MARKER_STYLE[marker] ?? 'yellow';
}

function fileLines(
  diff: ThresholdsDiff,
  path: string,
  opts: ThresholdsDiffOptions,
  paint: (text: string, style: ColorStyle) => string,
): string[] {
  const lines = wrapLine(
    {
      spans: [
        { text: 'Thresholds file', style: 'bold' },
        {
          text: ` ${diffFileText(diff, path)}: ${diffSentence(diff, opts.temporary === true)}`,
        },
      ],
      indent: 2,
    },
    opts,
  );
  const expired = diff.keys.filter((k) => k.muted?.expired === true);
  // The migration in one line (10-REQ-33), the workers (10-REQ-30), the sensitivity (10-REQ-29).
  for (const text of [migrationText(diff), workersChangeText(diff), sensitivityText(diff)]) {
    if (text !== null) lines.push(...wrapLine({ text: `  ${text}`, indent: 4 }, opts));
  }
  const tableOpts = { width: opts.width, color: opts.color, ascii: opts.ascii === true };
  const more = (text: string): string =>
    paint(`  … and ${text}${opts.diffPath === null ? '' : ' (see thresholds-diff.md)'}`, 'dim');

  // The biggest changes first (10-REQ-35); a new file has only new entries. The rest is in
  // thresholds-diff.md.
  const listed = diff.fileStatus === 'created' ? [] : sortedChanges(diff);
  const shown = listed.slice(0, MAX_DIFF_ROWS);
  if (shown.length > 0) {
    lines.push(
      '',
      paint('Biggest changes:', 'bold'),
      ...table(
        [
          { header: '' },
          {
            header: diff.kind === 'step' ? 'step' : 'endpoint',
            maxWidth: Math.max(MIN_KEY_WIDTH, Math.floor(opts.width * 0.35)),
          },
          { header: 'change', flex: true, minWidth: MIN_KEY_WIDTH, wrap: true },
        ],
        shown.map((k) => {
          const marker = diffMarker(k);
          return {
            cells: [marker, k.key, diffChange(diff.kind, k) + mutedSuffix(k)],
            cellStyles: [markerStyle(marker)],
          };
        }),
        tableOpts,
      ),
    );
    if (listed.length > shown.length) {
      lines.push(more(plural(listed.length - shown.length, 'more change')));
    }
  }
  // Skipped keys with their reason (10, chapter 9.1, 10-D-21).
  const skipped = diff.keys.filter((k) => k.category === 'skipped' && k.samples !== undefined);
  const skippedShown = skipped.slice(0, MAX_SKIPPED_ROWS);
  if (skippedShown.length > 0) {
    lines.push('');
    lines.push(
      ...table(
        [{ header: 'skipped', flex: true, minWidth: MIN_KEY_WIDTH }, { header: 'reason' }],
        skippedShown.map((k) => ({
          cells: [k.key, k.samples === undefined ? '' : skippedReasonText(diff.kind, k.samples)],
        })),
        tableOpts,
      ),
    );
    if (skipped.length > skippedShown.length) {
      lines.push(more(`${String(skipped.length - skippedShown.length)} more skipped`));
    }
  }
  if (expired.length > 0) {
    lines.push('');
    for (const k of expired) {
      lines.push(`  ${paint('!', 'yellow')} ${k.key} muted (expired ${k.muted?.until ?? ''})`);
    }
  }
  const unseen = diff.counts.unseen;
  if (unseen > 0) {
    const entries = plural(unseen, 'entry', 'entries');
    const verb = unseen === 1 ? 'was' : 'were';
    lines.push(
      '',
      opts.prune
        ? `  ${entries} not seen in this run ${verb} kept because ${unseen === 1 ? 'it is' : 'they are'} locked.`
        : opts.subset === true
          ? `  ${entries} ${verb} not seen in this run (it selects a subset of the tests) and ${verb} kept.`
          : `  ${entries} ${verb} not seen in this run and ${verb} kept. Run with PW_PERF_PRUNE=1 to remove them.`,
    );
  }
  return lines;
}

function mutedSuffix(k: KeyDiff): string {
  return k.muted !== undefined && !k.muted.expired ? ` (muted until ${k.muted.until})` : '';
}

/**
 * Console text of the thresholds diff (10-REQ-35): per file one sentence, the biggest changes
 * (at most MAX_DIFF_ROWS rows) and the skipped keys; expired mutings on their own line (10-REQ-21).
 * Ends with a newline.
 */
export function formatThresholdsDiff(diffs: ThresholdsDiff[], opts: ThresholdsDiffOptions): string {
  const paint = painter(opts.color);
  const lines: string[] = [];
  diffs.forEach((diff, i) => {
    lines.push(...fileLines(diff, opts.paths[i] ?? `${diff.kind} thresholds`, opts, paint));
  });
  const written = diffs.some((d) => d.fileStatus === 'created' || d.fileStatus === 'updated');
  lines.push('');
  lines.push(
    opts.temporary === true
      ? 'These thresholds are temporary (the setup check deletes them); there is nothing to commit.'
      : written
        ? 'Review the changes and commit the thresholds files.'
        : 'The thresholds files are up to date.',
  );
  if (opts.diffPath !== null) lines.push(`Diff: ${opts.diffPath}`);
  return `${lines.join('\n')}\n`;
}
