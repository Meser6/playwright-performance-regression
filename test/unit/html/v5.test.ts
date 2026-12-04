// The HTML report of 1.1.0 (11-REQ-61 – 11-REQ-63): cold vs warm, unsuccessful responses, the
// comparison with the thresholds run, the Slowest first calls ranking and the nonSuccess check.
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { RUN_REPORTS, readCase } from './fixtures.ts';

function page(name: string): string {
  return renderHtmlReport(readCase(join(RUN_REPORTS, `${name}.json`)).input);
}

/** The details block of an endpoint key: from its header to the end of its <details>. */
function details(markup: string, key: string): string {
  const [method = '', path = ''] = key.split(' ');
  const header = `<code class="fk"><b class="m">${method}</b> <span class="key">${path}</span></code>`;
  const at = markup.lastIndexOf('<div class="kd">', markup.indexOf(header));
  if (markup.indexOf(header) === -1 || at === -1) throw new Error(`no details of ${key}`);
  return markup.slice(at, markup.indexOf('</details></td>', at));
}

describe('key details of 1.1.0 (11-REQ-61, 11-REQ-62)', () => {
  test('11-AC-44 cold: Cold vs warm with the ratio and the Slowest first calls ranking', () => {
    const markup = page('cold');
    const tickets = details(markup, 'GET /api/tickets');
    expect(tickets).toContain('<h3>Cold vs warm');
    expect(tickets).toContain('<span class="sub">first calls in each pass</span>');
    expect(tickets).toContain('First call 1840 ms · warm p50 120 ms · <b>×15.4</b>');
    expect(tickets).toContain('Cold samples are not evaluated.');
    expect(details(markup, 'GET /api/users')).toContain(
      'Too few warm samples to set the first calls apart: they are included in the statistics.',
    );
    // A first call close to the warm median is not highlighted.
    expect(details(markup, 'POST /api/orders')).toContain('· ×1.1');
    expect(markup).toContain('<h4 id="rank-cold">Slowest first calls</h4>');
    expect(markup).toMatch(/data-rank="cold">.*\/api\/tickets.*\/api\/users/su);
    // One cold sample per shard of a merged run (17-REQ-15): every first call and the max.
    expect(details(page('merged'), 'GET /api/tickets')).toContain(
      'First 2 calls 1300 ms, 1400 ms · max 1400 ms · warm p50 118 ms · <b>×11.9</b>',
    );
  });

  test('11-AC-44 fast-failure: Unsuccessful responses and the nonSuccess check', () => {
    const markup = page('fast-failure');
    const me = details(markup, 'GET /api/me');
    expect(me).toContain('<h3>Unsuccessful responses <span class="sub">6 responses</span>');
    expect(me).toContain('<th scope="row">401</th><td>6</td><td>7.5 ms</td>');
    expect(me).toContain('Not part of the time statistics; the nonSuccess and errors rules count');
    expect(me).toMatch(/<th scope="row">non-success share<\/th>.*61\.0%/su);
    // A 500 is an error status: said in words, without a colour (11-REQ-70).
    expect(details(markup, 'POST /api/orders')).toContain('<th scope="row">500 (error)</th>');
    expect(markup).not.toContain('rank-cold');
  });

  test('11-AC-44 workload-shift: the comparison with the thresholds run, shifted row highlighted', () => {
    const markup = page('workload-shift');
    const search = details(markup, 'GET /api/search');
    expect(search).toContain('<h3>Compared with the thresholds run');
    expect(search).toContain(
      '<tr><th scope="row"><svg class="i c-warn" aria-hidden="true"><use href="#i-warn"/></svg>Per pass</th><td>4.0</td><td>1.0</td></tr>',
    );
    expect(details(markup, 'GET /api/tickets')).toContain(
      '<tr><th scope="row">Per pass</th><td>4.0</td><td>3.0</td></tr>',
    );
  });

  test('11-REQ-31 fast 401s rank under Highest failure rate, the name of the ranking in every report', () => {
    const fast = page('fast-failure');
    const ranking = fast.slice(fast.indexOf('Highest failure rate'));
    // GET /api/me answers only 401: not an error, but every response failed.
    expect(ranking.slice(0, ranking.indexOf('</ol>'))).toContain('/api/me');
    expect(fast).not.toContain('Highest error rate');
    const cold = page('cold');
    expect(cold).not.toContain('Highest error rate');
    expect(cold).toContain('Highest failure rate');
  });
});
