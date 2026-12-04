// The golden run reports (02-REQ-43), test runs of 2.0 (12-REQ-23): built through the pipeline and compared with
// test/golden/run-report/valid/<name>.json; GOLDEN_UPDATE=1 rewrites them (12-REQ-16) together with
// the console case test/golden/console/workload-shift.json. The diff must be reviewed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { parseRunReport } from '../../../src/core/schema/index.ts';
import { stringifyStable } from '../../../src/core/format/index.ts';
import { Aggregator } from '../../../src/core/stats/index.ts';
import { JournalAggregator, replayEntries } from '../../../src/reporter/pass-file.ts';
import type { PassEntry } from '../../../src/reporter/pass-file.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import {
  GOLDEN_REPORT_NAMES,
  feed,
  goldenReportCase,
  scenarioJournals,
  scenarioResults,
} from './golden-reports.ts';

const update = process.env['GOLDEN_UPDATE'] === '1';

function text(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

describe('golden run reports (02-REQ-43)', () => {
  for (const name of GOLDEN_REPORT_NAMES) {
    test(`${name}.json equals the report built by the pipeline and is valid`, () => {
      const c = goldenReportCase(name);
      const file = join(GOLDEN_DIR, 'run-report', 'valid', `${name}.json`);
      if (update) {
        writeFileSync(file, text(c));
        if (name === 'workload-shift') {
          writeFileSync(join(GOLDEN_DIR, 'console', `${name}.json`), text(c));
        }
      }
      expect(existsSync(file), file).toBe(true);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(text(c)));
      const parsed = parseRunReport(text(c.input), file);
      expect(parsed.ok, JSON.stringify(parsed.ok ? null : parsed.issues)).toBe(true);
    });
  }

  test('every golden report is a test run of 2.0: one main pass and its confirmation passes (12-REQ-23)', () => {
    for (const name of GOLDEN_REPORT_NAMES) {
      const report = goldenReportCase(name).input;
      expect(report.mode, name).toBe('test');
      const confirmation = report.evaluation.confirmation;
      const unsharded = confirmation.passes.filter((p) => p.shard === null).length;
      expect(report.passes, name).toEqual({ planned: 1, completed: 1 + unsharded, failed: [] });
      for (const shard of [...new Set(confirmation.passes.map((p) => p.shard))]) {
        const passes = confirmation.passes.filter((p) => p.shard === shard).map((p) => p.pass);
        expect(passes.length, name).toBeLessThanOrEqual(confirmation.maxPasses);
        expect(passes, name).toEqual(passes.map((_, i) => i + 2));
      }
    }
  });

  test('the cold report has an excluded and a kept cold block and STATS_COLD_SLOW', () => {
    const report = goldenReportCase('cold').input;
    // The slow first call of the main pass, 6 warm calls left (08-REQ-41, 08-REQ-42).
    expect(report.endpoints['GET /api/tickets']?.cold).toMatchObject({
      count: 1,
      excluded: true,
      reason: null,
      max: 1840,
    });
    // Called twice: one warm sample is too few, the cold one stays in the statistics.
    expect(report.endpoints['GET /api/users']?.cold).toMatchObject({
      count: 1,
      excluded: false,
      reason: 'too-few-samples',
      max: 900,
    });
    // Its slow start still gives a ratio to its warm sample (08-REQ-43).
    expect(report.endpoints['GET /api/users']?.cold).toMatchObject({ warmP50: 102, ratio: 8.82 });
    expect(report.warnings.map((w) => w.code)).toContain('STATS_COLD_SLOW');
    expect(report.evaluation.confirmation.passes).toEqual([]);
  });

  test('the workload-shift report shifts one key and confirms both slowdowns in 2 confirmation passes', () => {
    const report = goldenReportCase('workload-shift').input;
    const shift = report.warnings.find((w) => w.code === 'THRESHOLDS_WORKLOAD_SHIFT');
    expect(shift?.message).toContain('GET /api/search 4.0 → 1.0 samples per pass (×0.25)');
    expect(shift?.message).not.toContain('GET /api/tickets');
    const confirmation = report.evaluation.confirmation;
    expect(confirmation.passes.map((p) => [p.pass, p.keys, p.exceeded])).toEqual([
      [2, 2, 2],
      [3, 2, 2],
    ]);
    expect(confirmation.confirmed).toBe(2);
    expect(report.evaluation.status).toBe('failed');
  });

  test('17-AC-09 the merged golden report has two shards, a cold sample per shard and is valid', () => {
    const report = goldenReportCase('merged').input;
    expect(report.shards?.total).toBe(2);
    expect(report.shards?.list.map((s) => s.index)).toEqual([1, 2]);
    // Shard 2 ran a confirmation pass; the run has the smallest completed (17-REQ-16).
    expect(report.shards?.list.map((s) => s.passes)).toEqual([
      { planned: 1, completed: 1, failed: [] },
      { planned: 1, completed: 2, failed: [] },
    ]);
    expect(report.passes.completed).toBe(1);
    // One cold sample per shard in its main pass (17-REQ-15, 17-AC-11); enough warm calls are
    // left, so both stay out of the statistics (08-REQ-42).
    expect(report.endpoints['GET /api/tickets']?.cold).toMatchObject({
      count: 2,
      excluded: true,
      max: 1400,
      durations: [1300, 1400],
    });
    // Shard 2 confirmed its slower key on its own and the slowdown did not repeat (17-REQ-28).
    const confirmation = report.evaluation.confirmation;
    expect(confirmation.passes.map((p) => [p.shard, p.pass, p.keys, p.exceeded])).toEqual([
      [2, 2, 1, 0],
    ]);
    expect(confirmation.notConfirmed).toBe(1);
    expect(report.evaluation.status).toBe('passed');
    const parsed = parseRunReport(text(report), 'merged.json');
    expect(parsed.ok).toBe(true);
  });

  const options = () => {
    const resolved = resolveConfig({}, {});
    if (!resolved.ok) throw new Error('config');
    const cfg = resolved.value.config;
    return {
      advanced: cfg.advanced,
      successStatuses: cfg.measure.successStatuses,
      errors: { statuses: cfg.checks.errors.statuses },
      measuredProjects: new Set(['chromium']),
      evaluatedPercentile: cfg.checks.time.percentile.level,
      rawUrls: false,
      coldSamples: cfg.measure.coldSamples,
      minSamples: cfg.thresholds.method.minSamples,
    };
  };

  test('08-AC-26 replaying the pass journal picks the same cold samples (golden report cold)', () => {
    // The main pass of the cold report, recorded as a pass file (02-REQ-36).
    const live = new JournalAggregator(options());
    const journal: PassEntry[] = [];
    live.journal = journal;
    const report = goldenReportCase('cold').input;
    feed(live, scenarioResults('cold'));
    const replayed = new Aggregator(options());
    // The pass file is JSON: the replay reads what was written.
    replayEntries(replayed, JSON.parse(JSON.stringify(journal)) as PassEntry[]);
    const a = live.finalize();
    const b = replayed.finalize();
    expect(stringifyStable(b.endpoints)).toBe(stringifyStable(a.endpoints));
    for (const [key, agg] of Object.entries(report.endpoints)) {
      expect(a.endpoints[key]?.cold, key).toEqual(agg.cold);
    }
  });

  test('08-AC-26 merging the shard journals with pass boundaries picks the same cold samples (golden report merged)', () => {
    const journals = scenarioJournals('merged');
    // Shard 2 ran a confirmation pass: its boundary is in the journal (08-REQ-48, 17-REQ-10).
    expect(journals.map((j) => j.filter((e) => e[0] === 'p'))).toEqual([
      [],
      [['p', 2, 'confirmation']],
    ]);
    const merged = new Aggregator(options());
    for (const journal of journals) {
      merged.newSegment(1);
      replayEntries(merged, JSON.parse(JSON.stringify(journal)) as PassEntry[]);
    }
    const a = merged.finalize();
    const report = goldenReportCase('merged').input;
    for (const [key, agg] of Object.entries(report.endpoints)) {
      expect(a.endpoints[key]?.cold, key).toEqual(agg.cold);
      expect(a.endpoints[key]?.perPass, key).toEqual(agg.perPass);
    }
  });
});
