// The HTML report of a test run with a thresholds file of 1.x (11-REQ-64): the block in the verdict
// card and the warning first. The labels of approximate baselines come with the redesign (item 10).
import { describe, expect, test } from 'vitest';
import { renderHtmlReport } from '../../../src/html/render.ts';
import { legacyReport } from '../core/legacy-fixtures.ts';
import { fullRun } from './fixtures.ts';

describe('HTML report with a 1.x thresholds file (11-REQ-64)', () => {
  test('11-AC-46 the verdict card has the THRESHOLDS_METHOD_OUTDATED block with the thresholds command', () => {
    const report = legacyReport();
    expect(report.warnings[0]?.code).toBe('THRESHOLDS_METHOD_OUTDATED');
    const page = renderHtmlReport(report);
    const hero = page.slice(page.indexOf('<section class="hero'), page.indexOf('</section>'));
    expect(hero).toContain('class="note warn"');
    expect(hero).toContain('Thresholds from 1.x:');
    expect(hero).toContain('Derive the thresholds again: PW_PERF_MODE=thresholds');
    expect(hero).toContain('docs/upgrading.md#from-1x-to-20');
    expect(page.indexOf('THRESHOLDS_METHOD_OUTDATED')).toBeLessThan(
      page.indexOf('THRESHOLDS_WORKLOAD_SHIFT'),
    );
  });

  test('11-AC-46 a report without the warning has no block', () => {
    expect(renderHtmlReport(fullRun())).not.toContain('class="note warn"');
  });
});
