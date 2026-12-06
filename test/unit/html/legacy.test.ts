// The HTML report of a test run with a thresholds file of 1.x (11-REQ-64): the block in the verdict
// card, the warning first and the labels of approximate usual times and 1.x limits.
import { describe, expect, test } from 'vitest';
import { renderHtmlReport } from '../../../src/html/render.ts';
import { legacyReport } from '../core/legacy-fixtures.ts';
import { fullRun } from './fixtures.ts';

describe('HTML report with a 1.x thresholds file (11-REQ-64)', () => {
  test('11-AC-46 the verdict card has the THRESHOLDS_METHOD_OUTDATED block with the thresholds command', () => {
    const report = legacyReport();
    expect(report.warnings[0]?.code).toBe('THRESHOLDS_METHOD_OUTDATED');
    const page = renderHtmlReport(report);
    const hero = page.slice(page.indexOf('<section class="card hero'), page.indexOf('</section>'));
    expect(hero).toContain('<div class="act" role="note">');
    expect(hero).toContain('Thresholds from 1.x:');
    expect(hero).toContain(
      'Derive the thresholds again so that slowdowns fail the run: PW_PERF_MODE=thresholds',
    );
    expect(hero).toContain('docs/upgrading.md#from-1x-to-20');
    expect(page.indexOf('THRESHOLDS_METHOD_OUTDATED')).toBeLessThan(
      page.indexOf('THRESHOLDS_WORKLOAD_SHIFT'),
    );
  });

  test('11-AC-46 an approximate usual time and a 1.x limit are labelled in the table and the details', () => {
    const page = renderHtmlReport(legacyReport());
    const body = (key: string): string =>
      page.split('<tbody data-g=').find((b) => b.includes(`>${key}</span></code>`)) ?? '';
    const orders = body('/api/orders?status');
    const label = '<span class="tok">approximate baseline (from 1.x)</span>';
    expect(orders.split(label)).toHaveLength(3);
    expect(orders).toContain('<td class="num">≈500</td>');
    expect(orders).toContain('usually ≈500 ms');
    const payments = body('/api/payments');
    expect(payments).toContain('<span class="tok">1.x</span>');
    expect(payments).toContain('1.x limit');
    expect(payments).not.toContain('approximate');
  });

  test('11-AC-46 a report without the warning has no block', () => {
    expect(renderHtmlReport(fullRun())).not.toContain('class="act"');
  });
});
