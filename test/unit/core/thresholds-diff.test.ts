import { describe, expect, test } from 'vitest';
import { formatThresholdsDiff } from '../../../src/console/thresholds-diff.ts';
import type { ResolvedConfig } from '../../../src/core/config/index.ts';
import type { LoadedThresholds, LoadedThresholdsFile } from '../../../src/core/evaluate/index.ts';
import {
  DIFF_CATEGORIES,
  deriveThresholds,
  diffThresholds,
  formatThresholdsDiffMarkdown,
} from '../../../src/core/thresholds/index.ts';
import type { KeyDiff, ThresholdsDiff } from '../../../src/core/thresholds/index.ts';
import type { ThresholdsEntry } from '../../../src/core/types/index.ts';
import {
  absent,
  cfg,
  deriveOptions,
  existing,
  file,
  loadedFile,
  passesSpec,
  runReport,
} from './thresholds-helpers.ts';
import type { ReportAggregateSpec, ReportSpec } from './thresholds-helpers.ts';

/** Five passes of 40 samples around 120 ms (center 120, spread 0.016). */
const FAST: ReportAggregateSpec = passesSpec([118, 121, 120, 123, 119]);

/** The entry derived from FAST alone, without its source block. */
const FRESH: ThresholdsEntry = (() => {
  const r = deriveThresholds(
    runReport({ passes: 5, endpoints: { k: FAST } }),
    cfg(),
    existing(),
    deriveOptions(),
  );
  if (!r.ok) throw new Error('refused');
  const { source: _source, ...entry } = r.value.files[0]?.content?.entries['k'] ?? {};
  return entry;
})();

/** FRESH with another center (the rest of the baseline kept). */
function centered(center: number, more: Partial<ThresholdsEntry> = {}): ThresholdsEntry {
  const b = FRESH.baseline;
  if (b === undefined) throw new Error('no baseline');
  return { ...FRESH, baseline: { ...b, center }, ...more };
}

/** Typical spread of a file derived from FAST alone. */
const TYPICAL = { frequent: { value: 0.016, keys: 1 }, rare: { value: 0.2, keys: 0 } };

/** An api file with the typical spread of FAST. */
function fileOf(entries: Record<string, ThresholdsEntry>): LoadedThresholdsFile {
  return file('api', entries, undefined, TYPICAL);
}

/** Limits of FRESH in the diff (10-REQ-17). */
const FRESH_LIMITS = { center: 120, range: 2, maxErrorRate: 0.05, maxNonSuccessRate: 0.05 };

function diffs(
  spec: ReportSpec,
  files: LoadedThresholds = existing(),
  config: ResolvedConfig = cfg(),
  prune = false,
): ThresholdsDiff[] {
  const report = runReport({ passes: 5, ...spec });
  const result = deriveThresholds(report, config, files, deriveOptions({ prune }));
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value.files.map((f) => diffThresholds(files[f.kind], f, report, config));
}

function keyDiff(d: ThresholdsDiff | undefined, key: string): KeyDiff {
  const k = d?.keys.find((x) => x.key === key);
  if (k === undefined) throw new Error(`no diff for ${key}`);
  return k;
}

const CONSOLE = {
  width: 120,
  color: false,
  prune: false,
  diffPath: 'reports/pw-perf/thresholds-diff.md',
};

describe('diffThresholds (10, chapter 9)', () => {
  test('10-AC-09 every key of both versions and every skipped key is in exactly one category', () => {
    const entries: Record<string, ThresholdsEntry> = {
      'k-loosened': centered(100),
      'k-tightened': centered(140),
      'k-mixed': centered(100, { maxErrorRate: 0.5 }),
      'k-unchanged': { ...FRESH },
      'k-hysteresis': centered(125),
      'k-locked': centered(1, { locked: true }),
      'k-manual': { maxMedian: 1 },
      'k-unseen': { ...FRESH },
      'k-unseen-locked': { ...FRESH, locked: true },
      'k-skipped': { ...FRESH },
    };
    const endpoints: Record<string, ReportAggregateSpec> = {
      'k-added': FAST,
      'k-loosened': FAST,
      'k-tightened': FAST,
      'k-mixed': FAST,
      'k-unchanged': FAST,
      'k-hysteresis': FAST,
      'k-locked': FAST,
      'k-manual': FAST,
      'k-skipped': { other: 3 },
      'k-skipped-new': { other: 3 },
      'k-zero': { errors: 10 },
    };
    const [api] = diffs({ endpoints }, existing(fileOf(entries)));
    expect(Object.fromEntries(api?.keys.map((k) => [k.key, k.category]) ?? [])).toEqual({
      'k-added': 'added',
      'k-loosened': 'loosened',
      'k-tightened': 'tightened',
      'k-mixed': 'mixed',
      'k-unchanged': 'unchanged',
      'k-hysteresis': 'unchanged',
      'k-locked': 'locked',
      'k-manual': 'locked',
      'k-unseen': 'unseen',
      'k-unseen-locked': 'unseen',
      'k-skipped': 'skipped',
      'k-skipped-new': 'skipped',
      'k-zero': 'skipped',
    });
    expect(keyDiff(api, 'k-hysteresis').withinHysteresis).toBe(true);
    expect(keyDiff(api, 'k-unchanged').withinHysteresis).toBeUndefined();
    expect(keyDiff(api, 'k-manual').incomplete).toBe(true);
    expect(keyDiff(api, 'k-locked').incomplete).toBeUndefined();
    expect(keyDiff(api, 'k-added').limits).toEqual(FRESH_LIMITS);
    expect(Object.values(api?.counts ?? {}).reduce((a, b) => a + b, 0)).toBe(api?.keys.length);
    expect(api?.counts).toEqual({
      migrated: 0,
      added: 1,
      removed: 0,
      loosened: 1,
      tightened: 1,
      mixed: 1,
      unchanged: 2,
      locked: 2,
      unseen: 2,
      skipped: 3,
    });
    expect(Object.keys(api?.counts ?? {})).toEqual([...DIFF_CATEGORIES]);

    const [pruned] = diffs({ endpoints }, existing(fileOf(entries)), cfg(), true);
    expect(keyDiff(pruned, 'k-unseen').category).toBe('removed');
    expect(keyDiff(pruned, 'k-unseen').limits).toEqual(FRESH_LIMITS);
    expect(keyDiff(pruned, 'k-unseen-locked').category).toBe('unseen');
  });

  test('10-AC-09 directions: a higher center, range or ratio is looser; to null looser, from null stricter', () => {
    const [up] = diffs({ endpoints: { k: FAST } }, existing(fileOf({ k: centered(100) })));
    expect(keyDiff(up, 'k').changes).toEqual([
      { limit: 'center', before: 100, after: 120, direction: 'looser' },
    ]);
    const noRate = { ...FRESH };
    delete noRate.maxNonSuccessRate;
    const wider = centered(120, { maxNonSuccessRate: 0.3 });
    const [down] = diffs({ endpoints: { k: FAST } }, existing(fileOf({ k: wider })));
    expect(keyDiff(down, 'k')).toMatchObject({
      category: 'tightened',
      changes: [{ limit: 'maxNonSuccessRate', before: 0.3, after: 0.05, direction: 'stricter' }],
    });
    const b = FRESH.baseline;
    if (b === undefined) throw new Error('no baseline');
    const noisy = { ...FRESH, baseline: { ...b, spread: 0.2 } };
    const [range] = diffs({ endpoints: { k: FAST } }, existing(fileOf({ k: noisy })));
    expect(keyDiff(range, 'k').changes.map((c) => [c.limit, c.direction])).toEqual([
      ['range', 'stricter'],
    ]);
  });

  test('fileStatus: created, updated and unchanged', () => {
    const first = diffs({ endpoints: { k: FAST } });
    expect(first.map((d) => d.fileStatus)).toEqual(['created']);
    const report = runReport({ passes: 5, endpoints: { k: FAST } });
    const derived = deriveThresholds(report, cfg(), existing(), deriveOptions());
    if (!derived.ok) throw new Error('refused');
    const content = derived.value.files[0]?.content;
    if (content === null || content === undefined) throw new Error('no content');
    const again = diffs({ endpoints: { k: FAST }, runId: 'run-2' }, existing(loadedFile(content)));
    expect(again.map((d) => d.fileStatus)).toEqual(['unchanged']);
    const updated = diffs({ endpoints: { k: FAST, k2: FAST } }, existing(loadedFile(content)));
    expect(updated[0]?.fileStatus).toBe('updated');
  });

  test('10-AC-21 skipped keys are listed with their reason: five in the console, all in thresholds-diff.md', () => {
    const failing = Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((i) => [`GET /api/x-failing-${String(i)}`, { errors: 2 }]),
    ) as Record<string, ReportAggregateSpec>;
    const d = diffs({
      endpoints: {
        k: FAST,
        'GET /api/notes/does-not-exist': { other: 5 },
        'GET /api/two': { durations: [[2, 100]] },
        ...failing,
      },
    });
    expect(d[0]?.counts.skipped).toBe(7);
    expect(keyDiff(d[0], 'GET /api/two').category).toBe('added');
    const out = formatThresholdsDiff(d, { ...CONSOLE, paths: ['a.json'] });
    expect(out).toMatch(
      /^│ GET \/api\/notes\/does-not-exist +│ no successful responses \(5 × 404\) +│$/mu,
    );
    expect(out).toMatch(/^│ skipped +│ reason +│$/mu);
    expect(out.match(/^│ GET \/api\/(x-failing|notes)/gmu)).toHaveLength(5);
    expect(out).toContain('  … and 2 more skipped (see thresholds-diff.md)');
    // A new file has no table of changes (10-REQ-35).
    expect(out).not.toContain('Biggest changes:');
    const md = formatThresholdsDiffMarkdown(d, ['a.json']);
    expect(md.match(/^- `GET \/api\//gmu)).toHaveLength(7);
    expect(md).toContain('- `GET /api/notes/does-not-exist`: no successful responses (5 × 404)');
    expect(md).toContain('usually 120 ms (±2%)');
  });

  test('10-AC-13 the diff and thresholds-diff.md are produced also when no file changed', () => {
    const report = runReport({ passes: 5, endpoints: { k: FAST } });
    const first = deriveThresholds(report, cfg(), existing(), deriveOptions());
    if (!first.ok) throw new Error('refused');
    const content = first.value.files[0]?.content;
    if (content === null || content === undefined) throw new Error('no content');
    const d = diffs({ endpoints: { k: FAST }, runId: 'run-2' }, existing(loadedFile(content)));
    expect(d[0]?.counts.unchanged).toBe(1);
    const md = formatThresholdsDiffMarkdown(d, ['pw-perf-thresholds.json']);
    expect(md).toBe(
      [
        '# Thresholds diff',
        '',
        '## pw-perf-thresholds.json (unchanged)',
        '',
        '1 unchanged',
        '',
        'Usual noise between passes: frequent 0.016 (kept), rare 0.2 (no keys) (kept)',
        'Sensitivity: 0 of 1 endpoint detects only a slowdown of ×2 or more.',
        '',
      ].join('\n'),
    );
    expect(formatThresholdsDiff(d, { ...CONSOLE, paths: ['a.json'] })).toBe(
      [
        'Thresholds file a.json (unchanged): 1 endpoint unchanged — nothing to commit.',
        '  Sensitivity: 0 of 1 endpoint detects only a slowdown of ×2 or more.',
        '',
        'The thresholds files are up to date.',
        'Diff: reports/pw-perf/thresholds-diff.md',
        '',
      ].join('\n'),
    );
  });

  test('10-AC-17 a center 60% higher is marked large and with ! ; 40% is not', () => {
    const at = (factor: number): ThresholdsDiff[] =>
      diffs(
        { endpoints: { k: FAST } },
        existing(fileOf({ k: centered(Math.round(120 / factor)) })),
      );
    const much = at(1.6);
    expect(keyDiff(much[0], 'k').changes).toEqual([
      { limit: 'center', before: 75, after: 120, direction: 'looser', large: true },
    ]);
    expect(formatThresholdsDiff(much, { ...CONSOLE, paths: ['a'] })).toMatch(
      /^│ ↑! │ k +│ usually 75 → 120 ms \(×1\.60\), limit 125 → 170 ms +│$/mu,
    );
    expect(formatThresholdsDiffMarkdown(much, ['a'])).toContain(
      '| ↑! | `k` | usually 75 ms | usually 120 ms |',
    );
    const little = at(1.4);
    expect(keyDiff(little[0], 'k').changes[0]?.large).toBeUndefined();
    expect(formatThresholdsDiff(little, { ...CONSOLE, paths: ['a'] })).not.toContain('!');
  });

  test('10-AC-28 10-AC-29 thresholds-diff.md has the typical spread of both classes and the sensitivity line', () => {
    const typical = {
      frequent: { value: 0.03, keys: 1 },
      rare: { value: 0.2, keys: 0 },
    };
    const d = diffs(
      { endpoints: { k: FAST } },
      existing(file('api', { k: { ...FRESH } }, undefined, typical)),
    );
    const md = formatThresholdsDiffMarkdown(d, ['a']);
    expect(md).toContain(
      'Usual noise between passes: frequent 0.03 → 0.016, rare 0.2 (no keys) (kept)',
    );
    expect(md).toContain('Sensitivity: 0 of 1 endpoint detects only a slowdown of ×2 or more.');
  });

  test('10-AC-18 KeyDiff.muted is relative to the source startedAt; an expired muting has its own line', () => {
    const muted = (until: string): ThresholdsEntry =>
      centered(100, { gate: 'warn', note: 'n', until });
    const files = existing(
      file('api', {
        active: muted('2026-11-18'),
        expired: muted('2026-11-17'),
        plain: { ...FRESH },
      }),
    );
    const d = diffs(
      {
        endpoints: { active: FAST, expired: FAST, plain: FAST },
        startedAt: '2026-11-18T23:59:59.999Z',
      },
      files,
    );
    expect(keyDiff(d[0], 'active').muted).toEqual({ until: '2026-11-18', expired: false });
    expect(keyDiff(d[0], 'expired').muted).toEqual({ until: '2026-11-17', expired: true });
    expect(keyDiff(d[0], 'plain').muted).toBeUndefined();
    const text = formatThresholdsDiff(d, { ...CONSOLE, paths: ['a'] });
    expect(text).toContain('  ! expired muted (expired 2026-11-17)');
    expect(text).toContain('(muted until 2026-11-18)');
    expect(text).not.toContain('active muted (expired');
    const md = formatThresholdsDiffMarkdown(d, ['a']);
    expect(md).toContain('- `expired` muted (expired 2026-11-17)');
    expect(md).not.toContain('- `active` muted');
  });
});

describe('console and Markdown diff output (10, chapter 9.1, 10-REQ-19)', () => {
  const many = (n: number): Record<string, ReportAggregateSpec> =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [`GET /api/k${String(i).padStart(2, '0')}`, FAST]),
    );

  /** A file with one other entry: the keys of the run are added to it. */
  const UPDATED = () => existing(fileOf({ 'GET /api/zzz': { ...FRESH } }));

  test('10-AC-36 at most 10 rows per file in the console; every row in thresholds-diff.md', () => {
    const d = diffs({ endpoints: many(14) }, UPDATED());
    const text = formatThresholdsDiff(d, { ...CONSOLE, paths: ['api.json'] });
    expect(
      text.split('\n').filter((l) => l.startsWith('│ +  │') || l.startsWith('│ + │')).length,
    ).toBe(10);
    expect(text).toContain('  … and 4 more changes (see thresholds-diff.md)\n');
    const md = formatThresholdsDiffMarkdown(d, ['api.json']);
    expect(md.split('\n').filter((l) => l.startsWith('| + |')).length).toBe(14);
  });

  test('10-AC-36 the sentence of the file, the order of the changes and their texts', () => {
    const entries = {
      'GET /a-little': centered(110),
      'GET /b-half': centered(240),
      'GET /c-much': centered(70),
      'GET /d-rate': { ...FRESH, maxErrorRate: 0.5 },
      'GET /e-same': { ...FRESH },
      'GET /f-gone': { ...FRESH },
      'GET /g-locked': { ...FRESH, locked: true as const },
    };
    const run = Object.fromEntries(
      [...Object.keys(entries).filter((k) => k !== 'GET /f-gone'), 'GET /h-new'].map((k) => [
        k,
        FAST,
      ]),
    );
    const d = diffs({ endpoints: run }, existing(fileOf(entries)));
    const text = formatThresholdsDiff(d, { ...CONSOLE, width: 400, paths: ['a.json'] });
    expect(text.split('\n')[0]).toBe(
      'Thresholds file a.json (updated): 1 endpoint slower, 1 faster, 1 changed, 1 new, 2 unchanged, 1 locked, 1 not seen in this run — review the diff before you commit.',
    );
    const rows = text.split('\n').filter((l) => /^│ [↑↓±+-]/u.test(l));
    expect(
      rows.map((r) =>
        r
          .split('│')
          .slice(1, 4)
          .map((c) => c.trim())
          .join('|'),
      ),
    ).toEqual([
      '↑!|GET /c-much|usually 70 → 120 ms (×1.71), limit 120 → 170 ms',
      '↓|GET /b-half|usually 240 → 120 ms (×0.50), limit 290 → 170 ms',
      '↓|GET /d-rate|usually 120 ms, limit 170 ms; failing responses allowed up to 50% → 5%',
      '+|GET /h-new|new: usually 120 ms, limit 170 ms',
    ]);
    expect(text).not.toMatch(/±\d|Typical spread|errors 0\.|\b(?:baseline|spread|factor)\b/u);
    // The limit is the alarm limit of the check in an environment as fast as the thresholds run.
    expect(keyDiff(d[0], 'GET /h-new').usual).toEqual({
      before: null,
      after: { center: 120, limit: 170 },
    });
    const pruned = diffs({ endpoints: run }, existing(fileOf(entries)), cfg(), true);
    expect(formatThresholdsDiff(pruned, { ...CONSOLE, width: 400, paths: ['a.json'] })).toMatch(
      /^│ - +│ GET \/f-gone +│ removed \(was usually 120 ms\) +│$/mu,
    );
    const created = formatThresholdsDiff(diffs({ endpoints: run }), {
      ...CONSOLE,
      paths: ['a.json'],
    });
    expect(created).toContain(
      'Thresholds file a.json (new): 7 endpoints with their usual time — commit it.',
    );
  });

  test('09-D-24 the changes are a table; TERM=dumb draws it with +, - and |', () => {
    const d = diffs({ endpoints: many(2) }, UPDATED());
    const text = formatThresholdsDiff(d, { ...CONSOLE, paths: ['a'] });
    expect(text).toMatch(/^│ {3}│ endpoint +│ change +│$/mu);
    const dumb = formatThresholdsDiff(d, { ...CONSOLE, paths: ['a'], ascii: true });
    expect(dumb).not.toMatch(/[│┌┐└┘├┤┬┴┼─]/u);
    expect(dumb).toMatch(/^\| \+ \| /mu);
  });

  test('long keys are shortened in the middle, at least 30 columns', () => {
    const key = `GET /api/${'x'.repeat(100)}/end`;
    const d = diffs({ endpoints: { [key]: FAST } }, UPDATED());
    const text = formatThresholdsDiff(d, { ...CONSOLE, width: 80, paths: ['a'] });
    const row = text.split('\n').find((l) => l.startsWith('│ + │'));
    expect(row).toMatch(/^│ \+ │ GET \/api\/x+…x+\/end │ new: usually 120 ms/u);
    // "│ + │ " + key of 30 columns + " │ " (09-REQ-22).
    expect(row?.indexOf('new: usually')).toBe(6 + 30 + 3);
  });

  test('a long key gets 35% of the width, at least 30 columns (09-REQ-22, 09-D-48)', () => {
    const key = 'GET /api/trpc/user.notifications.unreadTicket.count?batch';
    const d = diffs({ endpoints: { [key]: FAST } }, UPDATED());
    for (const [width, keyWidth] of [
      [80, 30],
      [100, 35],
      [120, 42],
    ] as const) {
      const lines = formatThresholdsDiff(d, { ...CONSOLE, width, paths: ['a'] }).split('\n');
      const row = lines.find((l) => l.startsWith('│ + │')) ?? '';
      const cells = row.split('│').slice(1, -1);
      expect(cells[1]?.length).toBe(keyWidth + 2);
      expect(cells[1]).toContain('…');
      expect(row.length).toBeLessThanOrEqual(width);
    }
  });

  test('the unseen hint names PW_PERF_PRUNE (04-REQ-70), or locked entries after pruning', () => {
    const files = existing(fileOf({ gone: { ...FRESH }, kept: { ...FRESH, locked: true } }));
    const d = diffs({ endpoints: { k: FAST } }, files);
    expect(formatThresholdsDiff(d, { ...CONSOLE, paths: ['a'] })).toContain(
      '  2 entries were not seen in this run and were kept. Run with PW_PERF_PRUNE=1 to remove them.',
    );
    const p = diffs({ endpoints: { k: FAST } }, files, cfg(), true);
    expect(formatThresholdsDiff(p, { ...CONSOLE, prune: true, paths: ['a'] })).toContain(
      '  1 entry not seen in this run was kept because it is locked.',
    );
  });

  test('a run of a subset of the tests does not advise PW_PERF_PRUNE (04-REQ-35)', () => {
    const files = existing(fileOf({ gone: { ...FRESH }, kept: { ...FRESH, locked: true } }));
    const d = diffs({ endpoints: { k: FAST } }, files);
    const text = formatThresholdsDiff(d, { ...CONSOLE, subset: true, paths: ['a'] });
    expect(text).toContain(
      '  2 entries were not seen in this run (it selects a subset of the tests) and were kept.',
    );
    expect(text).not.toContain('PW_PERF_PRUNE');
  });

  test("the wizard's check: its temporary files are not to be committed (04-REQ-58)", () => {
    const d = diffs({ endpoints: { k: FAST } });
    const text = formatThresholdsDiff(d, { ...CONSOLE, temporary: true, paths: ['/tmp/x/a.json'] });
    expect(text.replace(/\n {2}/gu, ' ')).toContain(
      'Thresholds file /tmp/x/a.json (new): 1 endpoint with its usual time — temporary, nothing to commit.',
    );
    expect(text).toContain(
      'These thresholds are temporary (the setup check deletes them); there is nothing to commit.',
    );
    expect(text).not.toContain('commit the thresholds files');
  });

  test('colors only when requested', () => {
    const d = diffs({ endpoints: { k: FAST } }, UPDATED());
    expect(formatThresholdsDiff(d, { ...CONSOLE, paths: ['a'] })).not.toContain('\u001b[');
    expect(formatThresholdsDiff(d, { ...CONSOLE, color: true, paths: ['a'] })).toContain(
      '\u001b[32m+\u001b[0m',
    );
  });

  test('Markdown escapes pipes and backticks of keys', () => {
    const d = diffs({ endpoints: { 'GET /a|b': FAST, 'GET /`x`': FAST } });
    const md = formatThresholdsDiffMarkdown(d, ['a']);
    expect(md).toContain('| + | `GET /a\\|b` |');
    expect(md).toContain('| + | GET /`x` |');
  });

  test('values: the center in ms, the usual range in ±%, ratios with 3 places', () => {
    const [api] = diffs(
      { endpoints: { k: passesSpec([2600, 2650, 2550, 2610, 2590]) } },
      existing(absent('api')),
    );
    const md = formatThresholdsDiffMarkdown(api === undefined ? [] : [api], ['a']);
    expect(md).toMatch(/usually 2600 ms \(±\d+%\) · errors 0\.050 · nonSuccess 0\.050/u);
  });
});
