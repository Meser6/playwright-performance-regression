import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { textWidth, truncateMiddle } from '../../../src/console/text.ts';
import { describeKey, describeRun, samplesPerPass } from '../../../src/core/describe/index.ts';
import { stringifyStable } from '../../../src/core/format/index.ts';
import { parseRunReport } from '../../../src/core/schema/index.ts';
import type { Issue, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { CONSOLE_REPORTS, PENDING, buildReport, smallRun, usual } from '../core/console-reports.ts';

// Golden console summaries (12-REQ-14): test/golden/console/<name>.json holds a run report,
// <name>.w<width>.txt the expected text without colors (<name>.dumb.txt: TERM=dumb, width 100).
// The reports of CONSOLE_REPORTS are built through evaluate(). GOLDEN_UPDATE=1 rewrites the files
// (12-REQ-16); the diff must be reviewed.
const DIR = join(GOLDEN_DIR, 'console');
const update = process.env['GOLDEN_UPDATE'] === '1';
if (update) {
  for (const [name, { description, spec }] of Object.entries(CONSOLE_REPORTS)) {
    writeFileSync(
      join(DIR, `${name}.json`),
      `${JSON.stringify({ description, input: buildReport(spec) }, null, 2)}\n`,
    );
  }
}

function report(name: string): RunReport {
  const data = JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as { input: RunReport };
  return data.input;
}

const NAMES = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => f.slice(0, -'.json'.length));

const WIDE = { width: 120, color: false };
/** Wide enough for every text in one line. */
const ONE_LINE = { width: 2000, color: false };

function expectGolden(name: string, suffix: string, text: string): void {
  const file = join(DIR, `${name}.${suffix}.txt`);
  if (update) {
    writeFileSync(file, text);
    return;
  }
  expect(existsSync(file), file).toBe(true);
  expect(text).toBe(readFileSync(file, 'utf8'));
}

/** Rows of a table as `cell|cell|…`, wrapped lines joined. */
function rows(text: string, header: string): string[] {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith('│') && l.includes(header));
  if (from === -1) return [];
  const result: string[][] = [];
  for (const line of lines.slice(from + 2)) {
    if (!line.startsWith('│')) break;
    const cells = line
      .split('│')
      .slice(1, -1)
      .map((c) => c.trim());
    const last = result.at(-1);
    if (cells[0] === '' && last !== undefined) {
      cells.forEach((c, i) => (last[i] = `${last[i] ?? ''} ${c}`.trim()));
    } else result.push(cells);
  }
  return result.map((r) => r.join('|'));
}

function warning(code: string, i: number): Issue {
  return { code, message: `message ${String(i)}`, hint: `hint ${String(i)}` };
}

describe('09-AC-36 table of the new keys on the default limit (09-REQ-37)', () => {
  function withNew(
    count: number,
    over: Record<number, 'block' | 'warn'> = {},
    steps = false,
  ): RunReport {
    const r = buildReport({
      keys: {
        'GET /api/known': { durations: [[8, 100]], entry: usual(100) },
        ...Object.fromEntries(
          Array.from({ length: count }, (_, i) => [
            `GET /api/new-${String(i).padStart(2, '0')}`,
            over[i] === undefined
              ? { durations: [[8, 90]] as [number, number][] }
              : { durations: [[8, 2500]] as [number, number][], later: [2500, 2500] },
          ]),
        ),
      },
      ...(steps
        ? {
            steps: {
              known: { durations: [[8, 100]], entry: usual(100) },
              'new step': { durations: [[8, 90]] },
            },
          }
        : {}),
    });
    for (const [i, how] of Object.entries(over)) {
      if (how === 'block') continue;
      const key = r.endpoints[`GET /api/new-${i.padStart(2, '0')}`];
      for (const check of key?.evaluation.checks ?? []) check.blocking = false;
    }
    return r;
  }

  test('keys over the limit first, then the others, with median, limit and result', () => {
    const r = withNew(3, { 0: 'warn', 1: 'block' });
    r.config.gate = { ...r.config.gate, defaultThresholds: 'warn' };
    const text = formatSummary(r, WIDE);
    expect(text).toContain('New endpoints (no entry in the thresholds file, default limit):\n');
    expect(rows(text, 'median ')).toEqual([
      '❌|GET /api/new-01|2500 ms|2000 ms|too slow, fails the run',
      '⚠|GET /api/new-00|2500 ms|2000 ms|too slow, warning only',
      '✅|GET /api/new-02|90 ms|2000 ms|within the limit',
    ]);
    expect(text).toContain(
      'median: limit 2000 ms (default for new endpoints) → 2500 ms (3 of 3 passes)',
    );
  });

  test('at most 10 rows, then the "more" line; both kinds in one table', () => {
    const text = formatSummary(withNew(12), WIDE);
    expect(rows(text, 'median ')).toHaveLength(10);
    expect(text).toContain('  … and 2 more new endpoints (see report)');
    const both = formatSummary(withNew(1, {}, true), WIDE);
    expect(both).toContain('New endpoints and steps (no entry in the thresholds file');
    expect(both).toContain('│ endpoint / step ');
    expect(formatSummary(withNew(1), { ...WIDE, ascii: true })).toContain('| ✔ | GET /api/new-00');
  });

  test('no row for a key without successful samples (intentional 404s)', () => {
    const r = withNew(2);
    const missing = r.endpoints['GET /api/new-01'];
    if (missing === undefined) throw new Error('no key');
    missing.successCount = 0;
    missing.nonSuccessCount = missing.count;
    expect(rows(formatSummary(r, WIDE), 'median ')).toEqual([
      '✅|GET /api/new-00|90 ms|2000 ms|within the limit',
    ]);
  });

  test('no table in thresholds mode, with a missing file or a file without entries', () => {
    const title = 'default limit):';
    const thresholds = withNew(1);
    expect(formatSummary(thresholds, WIDE)).toContain(title);
    thresholds.mode = 'thresholds';
    expect(formatSummary(thresholds, WIDE)).not.toContain(title);
    const missingFile = withNew(1);
    missingFile.thresholdFiles = missingFile.thresholdFiles.map((f) => ({
      ...f,
      status: 'missing' as const,
    }));
    expect(formatSummary(missingFile, WIDE)).not.toContain(title);
    // No key from the file and no unseen entries: the file is empty (THRESHOLDS_FILE_EMPTY).
    const empty = withNew(1);
    for (const a of Object.values(empty.endpoints)) a.evaluation.thresholdSource = 'default';
    expect(formatSummary(empty, WIDE)).not.toContain(title);
  });
});

describe('console summary golden files', () => {
  test('golden reports are valid run reports; those of CONSOLE_REPORTS are built by evaluate()', () => {
    for (const name of NAMES) {
      const parsed = parseRunReport(stringifyStable(report(name)), name);
      expect(parsed.ok, `${name} ${JSON.stringify(parsed)}`).toBe(true);
    }
    for (const [name, { spec }] of Object.entries(CONSOLE_REPORTS)) {
      expect(report(name), name).toEqual(JSON.parse(JSON.stringify(buildReport(spec))));
    }
  });

  test('09-AC-08 the summary of a golden report equals its text file at width 120 without colors', () => {
    for (const name of NAMES) expectGolden(name, 'w120', formatSummary(report(name), WIDE));
  });

  test('09-AC-08 09-AC-64 at width 60 keys are shortened and the text wraps inside the row', () => {
    const text = formatSummary(report('failed-run'), { width: 60, color: false });
    expectGolden('failed-run', 'w60', text);
    expect(rows(text, 'what changed')).toHaveLength(3);
    expect(text).not.toMatch(/\d+ *│?\n[^\n]*?│? *ms\b/u);
    // 09-AC-67: the links are one line each, longer than the terminal.
    const docs = text.split('\n').filter((l) => l.includes('Docs: '));
    expect(docs).toEqual([
      '    Docs: https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/troubleshooting.md#thresholds_keys_on_defaults',
    ]);
  });

  test('09-AC-63 the layout of failed-run: sections, summary lines, tables, verdict, report', () => {
    const text = formatSummary(report('failed-run'), WIDE);
    const order = [
      '────',
      'playwright-performance-regression · mode: test · env: qa',
      '⚠ Requires action (1)\n',
      'ℹ Information (3): COLLECTOR_REQUESTS_PENDING ×10, ',
      'Checked: 10 endpoints: ',
      'Confirmation: ',
      'Environment: ',
      'Muted: POST /api/reports/export until 2026-12-31 — "Depends on report service',
      'New endpoints (',
      '│ what changed ',
      '  slowest: GET /api/orders/:id — 1240 ms in "orders › open order" (tests/orders.spec.ts:42)\nGlossary: ',
      '❌  FAILED  1 endpoint too slow, 1 endpoint with failing responses │',
      'Report: /home/ci/app/reports/pw-perf/report.html',
    ];
    const at = order.map((part) => text.indexOf(part));
    expect(at).not.toContain(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test('09-AC-73 the Glossary line under the slowest lines, only when something was slower', () => {
    const glossary =
      'Glossary: https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary';
    const failed = formatSummary(report('failed-run'), WIDE);
    expect(failed).toContain(`(tests/orders.spec.ts:42)\n${glossary}\n`);
    // 09-AC-67: not wrapped at width 60 either.
    expect(formatSummary(report('failed-run'), { width: 60, color: false })).toContain(
      `\n${glossary}\n`,
    );
    // Without the table of keys over their limit: under the summary lines.
    const unconfirmed = formatSummary(report('unconfirmed-only'), WIDE);
    expect(unconfirmed).toMatch(/\nEnvironment: [^\n]+\nGlossary: \S+#glossary\n\n/u);
    for (const name of ['passed', 'thresholds-mode']) {
      expect(formatSummary(report(name), WIDE), name).not.toContain('Glossary:');
    }
    // A report of a version that is not semver has no link.
    const dev = report('failed-run');
    dev.tool.version = 'dev';
    expect(formatSummary(dev, WIDE)).not.toContain('Glossary:');
  });

  test('09-AC-63 no statistics vocabulary in any golden console text', () => {
    const texts = [DIR, join(GOLDEN_DIR, 'diff')].flatMap((dir) =>
      readdirSync(dir)
        .filter((f) => f.endsWith('.txt'))
        .map((f): [string, string] => [f, readFileSync(join(dir, f), 'utf8')]),
    );
    expect(texts.length).toBeGreaterThan(10);
    for (const [name, text] of texts) {
      expect(text, name).not.toMatch(/\b(?:factor|baseline|spread)\b/iu);
      expect(text, name).not.toMatch(
        /│ (?:kind|rule|over|src|flag) +│|\bHARD\b|\d\.\d{3} \(\d\.\d{3}\)/u,
      );
    }
  });

  test('09-AC-64 one row per key, blocking first, then by exceedance; at most 20 rows', () => {
    const text = formatSummary(report('failed-run'), WIDE);
    expect(rows(text, 'what changed')).toEqual([
      '❌|POST /api/orders|80% of responses were 401 (16 of 20; was 0%, limit 5%)|fails the run',
      '❌|GET /api/orders/:id|median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); other endpoints ×1.07|fails the run',
      '⚠|POST /api/reports/export|median: limit 2000 ms (manual) → 2150 ms (3 of 3 passes)|muted',
    ]);
    const many = buildReport({
      keys: Object.fromEntries(
        Array.from({ length: 22 }, (_, i) => [
          `GET /api/slow/${String(i).padStart(2, '0')}`,
          { durations: [[8, 3000 + i]], later: [3000, 3000] },
        ]),
      ),
    });
    const list = formatSummary(many, WIDE);
    expect(rows(list, 'what changed')).toHaveLength(20);
    expect(list).toContain('  … and 2 more keys over the limit (see report)');
    expect(list.match(/^ {2}slowest: /gmu) ?? []).toHaveLength(0);
  });

  test('09-AC-64 the time and the responses of one key are one description; the effects', () => {
    const both = smallRun({ durations: [[4, 900]], later: [900, 900] });
    const key = { ...both.keys['GET /api/orders/:id'], other: 16, otherStatus: '401' };
    both.keys['GET /api/orders/:id'] = key;
    for (const k of ['GET /api/cart', 'GET /api/tickets', 'GET /api/users', 'POST /api/orders']) {
      const spec = both.keys[k];
      const center = spec?.durations?.[0]?.[1] ?? 0;
      if (spec !== undefined) spec.durations = [[8, center * 1.07]];
    }
    const text = formatSummary(buildReport(both), WIDE);
    expect(rows(text, 'what changed')).toEqual([
      '❌|GET /api/orders/:id|median: usually 200 ms, limit 268 ms → 900 ms (×4.5; 3 of 3 passes); 80% of responses were 401 (16 of 20; was 0%, limit 5%); other endpoints ×1.07|fails the run',
    ]);
  });

  test('09-AC-41 a shifted key says how often it was called per pass (golden workload-shift)', () => {
    const text = formatSummary(report('workload-shift'), ONE_LINE);
    const row = rows(text, 'what changed').find((r) => r.includes('/api/search')) ?? '';
    expect(row).toMatch(/; called 1 time per pass instead of 4\|/u);
    expect(text).not.toContain('Workload:');
    expect(text).not.toMatch(/│ +\d+\/\d+ │/u);
  });

  test('09-AC-62 the base side of the numbers is per pass of the thresholds run, at least 1', () => {
    expect(samplesPerPass(70, 5)).toBe(14);
    expect(samplesPerPass(2, 5)).toBe(1);
    expect(samplesPerPass(0, 5)).toBe(0);
  });

  test('09-AC-71 a thresholds run has the comparison line instead of summary lines and tables', () => {
    const text = formatSummary(report('thresholds-mode'), ONE_LINE);
    expect(text).not.toMatch(/^(?:Checked|Confirmation|Environment):/mu);
    expect(text).not.toContain('what changed');
    expect(text).not.toContain('default limit');
    expect(text.match(/^Compared with the previous thresholds: .*$/gmu)).toEqual([
      'Compared with the previous thresholds: 1 endpoint was slower than usual in 3 of 3 passes (GET /api/orders/:id); a measurement run would fail.',
    ]);
    expect(text).toMatch(
      /ℹ Information \(\d\): COLLECTOR_REQUESTS_PENDING ×10[^]*details in the report/u,
    );
    expect(text).toContain(
      'PASSED WITH WARNINGS  1 endpoint slower than usual compared with the previous thresholds (informational) │',
    );
  });

  test('09-AC-66 groups, merged entries and the Information line', () => {
    const info = report('unconfirmed-only');
    info.warnings = [
      ...PENDING,
      { code: 'THRESHOLDS_MUTED', message: '1 key is muted.', hint: 'h' },
      { code: 'EVAL_NOT_CONFIRMED', message: 'm', hint: 'h' },
    ];
    const text = formatSummary(info, ONE_LINE);
    expect(text).not.toContain('Requires action');
    expect(text).toContain(
      '\nℹ Information (3): COLLECTOR_REQUESTS_PENDING ×10, THRESHOLDS_MUTED, EVAL_NOT_CONFIRMED — details in the report (Warnings).\n',
    );
    expect(text).not.toContain('still pending');
    expect(text).not.toContain('Docs:');
    const action = report('unconfirmed-only');
    action.warnings = [
      { code: 'ATTACHMENT_DUPLICATE', message: 'same', hint: 'h', count: 3 },
      { code: 'ATTACHMENT_DUPLICATE', message: 'other', hint: 'second hint' },
      ...Array.from({ length: 9 }, (_, i) => warning(`X_CODE_${String(i)}`, i)),
      warning('THRESHOLDS_METHOD_OUTDATED', 99),
    ];
    const list = formatSummary(action, ONE_LINE);
    expect(list).toContain('⚠ Requires action (12)\n  ⚠ THRESHOLDS_METHOD_OUTDATED: message 99\n');
    expect(list).toContain('  ⚠ ATTACHMENT_DUPLICATE ×3: same\n    Hint: h\n    Docs: ');
    expect(list).toContain('  ⚠ ATTACHMENT_DUPLICATE: other\n');
    expect(list.match(/^ {2}⚠ /gmu)).toHaveLength(10);
    expect(list).toContain('  … and 2 more (see report)\n');
    // 09-AC-67: a code outside the catalog has no link.
    expect(list).toContain('    Hint: hint 1\n  ⚠ X_CODE_2');
  });

  test('09-AC-67 every error has its link; the catalog decides', () => {
    expect(formatSummary(report('tool-error'), WIDE)).toMatch(
      /^❌ Errors \(1\)\n {2}❌ SCHEMA_INVALID_JSON: [^]*?\n {4}Docs: https:\/\/github\.com\/\S+\/blob\/v\S+\/docs\/troubleshooting\.md#schema_invalid_json$/mu,
    );
  });

  test('09-AC-33 the verdict counts the keys by what is wrong', () => {
    expect(formatSummary(report('failed-run'), WIDE)).toContain(
      '│ ❌  FAILED  1 endpoint too slow, 1 endpoint with failing responses │',
    );
    const tolerated = report('failed-run');
    tolerated.evaluation.status = 'warned';
    tolerated.config.gate = { ...tolerated.config.gate, tolerance: 2 };
    expect(formatSummary(tolerated, ONE_LINE)).toContain(
      'PASSED WITH WARNINGS  2 endpoints too slow, 1 endpoint with failing responses; none fails the run (gate.tolerance: 2) │',
    );
  });

  test('09-AC-21 colors mark headings, codes, hints, rows and the verdict; without them the text is the same', () => {
    const ESC = String.fromCharCode(27);
    const plain = formatSummary(report('failed-run'), WIDE);
    const colored = formatSummary(report('failed-run'), { width: 120, color: true });
    expect(plain).not.toContain(ESC);
    expect(colored.replace(new RegExp(`${ESC}\\[[0-9;]*m`, 'gu'), '')).toBe(plain);
    const lines = colored.split('\n');
    // Dim separator over the whole width, then the bold header.
    expect(lines[0]).toBe(`${ESC}[2m${'─'.repeat(120)}${ESC}[0m`);
    expect(lines[1]).toMatch(
      new RegExp(`^${ESC}\\[1mplaywright-performance-regression · mode: test`, 'u'),
    );
    // Sections: yellow heading and code; dim hints, links and the Information line.
    expect(colored).toContain(`${ESC}[33m⚠ Requires action (1)${ESC}[0m\n`);
    expect(colored).toContain(`${ESC}[33m  ⚠ THRESHOLDS_KEYS_ON_DEFAULTS${ESC}[0m: `);
    expect(colored).toContain(`${ESC}[2m    Hint: New endpoints or steps`);
    expect(colored).toContain(`${ESC}[2m    Docs: https://github.com/`);
    expect(colored).toContain(`${ESC}[2mℹ Information (3): `);
    for (const label of ['Checked', 'Confirmation', 'Environment', 'Muted', 'Report']) {
      expect(colored).toContain(`${ESC}[1m${label}:${ESC}[0m`);
    }
    // Tables: dim lines, bold head row, blocking rows red, the others yellow.
    const head = lines.find((l) => l.includes('what changed')) ?? '';
    expect(head.startsWith(`${ESC}[2m│${ESC}[0m ${ESC}[1m`)).toBe(true);
    const row = (text: string) => lines.find((l) => l.includes(text)) ?? '';
    expect(row('80% of responses')).toContain(
      `${ESC}[31m❌${ESC}[0m ${ESC}[2m│${ESC}[0m ${ESC}[31mPOST`,
    );
    expect(row('limit 2000 ms (manual)')).toContain(
      `${ESC}[33m⚠ ${ESC}[0m ${ESC}[2m│${ESC}[0m ${ESC}[33mPOST`,
    );
    // Verdict: a box in the verdict color with a badge on a colored background.
    expect(colored).toContain(`${ESC}[31m╭`);
    expect(colored).toContain(`❌ ${ESC}[1;97;41m FAILED ${ESC}[0m 1 endpoint too slow, `);
    const errors = formatSummary(report('tool-error'), { width: 120, color: true });
    expect(errors).toContain(`${ESC}[31m❌ Errors (1)${ESC}[0m`);
    expect(errors).toContain(`${ESC}[31m  ❌ SCHEMA_INVALID_JSON${ESC}[0m: `);
    expect(errors).toContain(`❌ ${ESC}[1;97;45m ERROR ${ESC}[0m `);
    expect(formatSummary(report('passed'), { width: 120, color: true })).toContain(
      `✅ ${ESC}[1;30;42m PASSED ${ESC}[0m `,
    );
    expect(formatSummary(report('confirmation-off'), { width: 120, color: true })).toContain(
      `⚠ ${ESC}[1;30;43m PASSED WITH WARNINGS ${ESC}[0m `,
    );
  });

  test('20-AC-06 a measure-only run at width 120, 60 and TERM=dumb: tables, no judgement', () => {
    const r = report('measure');
    const wide = formatSummary(r, WIDE);
    const narrow = formatSummary(r, { width: 60, color: false });
    const dumb = formatSummary(r, { width: 100, color: false, ascii: true });
    expectGolden('measure', 'w60', narrow);
    expectGolden('measure', 'dumb', dumb);
    expect(dumb).toMatch(/^[\x20-\x7e✔✖!─·…—›×→\n]*$/u);
    expect(rows(wide, 'median')).toHaveLength(10);
    for (const text of [wide, narrow, dumb, formatSummary(report('measure-nothing'), WIDE)]) {
      expect(text).not.toMatch(/slower|limit|usual|passed the|too slow/iu);
    }
    // No status color for the verdict (20-REQ-10): neither green, yellow nor red.
    const colored = formatSummary(r, { width: 120, color: true });
    const verdict = colored.split('\n').find((l) => l.includes('MEASURED')) ?? '';
    // eslint-disable-next-line no-control-regex
    const used = [...verdict.matchAll(/\u001b\[([\d;]+)m/gu)].flatMap((m) =>
      (m[1] ?? '').split(';'),
    );
    expect(used.filter((c) => /^(3|4|9|10)[123]$/u.test(c))).toEqual([]);
  });

  test('09-AC-29 NO_COLOR keeps frames and emoji; TERM=dumb gives ASCII frames and text marks', () => {
    const dumb = formatSummary(report('failed-run'), { width: 100, color: false, ascii: true });
    expectGolden('failed-run', 'dumb', dumb);
    expect(dumb).toMatch(/^[\x20-\x7e✔✖!─·…—›×→\n]*$/u);
    expect(dumb).toContain('! Requires action (1)\n  ! THRESHOLDS_KEYS_ON_DEFAULTS: ');
    expect(dumb).toContain('i Information (3): ');
    expect(dumb).toContain('| ✖ | GET /api/orders/:id ');
    expect(dumb).toContain('| ✖  FAILED  1 endpoint too slow, ');
    // The same words in the same order: only frames and marks differ.
    const words = (text: string) =>
      text
        .replace(/[^A-Za-z0-9 ]+/gu, ' ')
        .replace(/ i Information/u, ' Information')
        .split(/\s+/u)
        .join(' ');
    expect(words(formatSummary(report('failed-run'), { ...ONE_LINE, ascii: true }))).toBe(
      words(formatSummary(report('failed-run'), ONE_LINE)),
    );
  });

  test('09-AC-30 the header counts the tests; the verdict of a run without failures is not changed by them', () => {
    const r = report('unconfirmed-only');
    r.tests = { status: 'failed', expected: 47, unexpected: 1, flaky: 0, skipped: 0 };
    r.warnings.push({ code: 'TESTS_FAILED', message: 'm', hint: 'h' });
    const text = formatSummary(r, WIDE);
    expect(text).toContain('48 tests (47 passed, 1 failed)');
    expect(text).toContain('TESTS_FAILED — details in the report (Warnings).');
    expect(text).toContain('✅  PASSED  nothing too slow or failing');
  });

  test('frames close: every line of a box or table has the width of its top line', () => {
    for (const name of NAMES) {
      for (const ascii of [false, true]) {
        const text = formatSummary(report(name), { width: 120, color: false, ascii });
        let width = -1;
        for (const line of text.split('\n')) {
          if (/^[╭┌+]/u.test(line)) width = textWidth(line);
          else if (/^[│|]/u.test(line)) expect(textWidth(line), `${name}: ${line}`).toBe(width);
        }
      }
    }
  });

  test('09-AC-22 ERROR names the cause: too many failed tests is not a tool error', () => {
    const text = formatSummary(report('tests-failed-too-many'), { width: 120, color: false });
    expect(text).toContain(
      '│ ❌  ERROR  too many failed tests (30 of 101 executions); the performance result is not trustworthy │\n',
    );
    expect(text).not.toContain('tool error');
    expect(formatSummary(report('tool-error'), { width: 120, color: false })).toContain(
      '│ ❌  ERROR  1 tool error; the performance result is not trustworthy │\n',
    );
    const both = report('tests-failed-too-many');
    both.toolErrors.push(
      { code: 'RUN_INCOMPLETE', message: 'The run timed out.' },
      { code: 'REPORT_WRITE_FAILED', message: 'x' },
    );
    expect(formatSummary(both, { width: 300, color: false })).toContain(
      '❌  ERROR  too many failed tests (30 of 101 executions), the run did not complete, 1 tool error; the performance result is not trustworthy',
    );
  });

  test('09-AC-24 one Report line with the absolute path of report.html, else report.json', () => {
    const text = formatSummary(report('passed'), { width: 120, color: false });
    expect(text.endsWith('\nReport: /work/app/reports/pw-perf/report.html\n')).toBe(true);
    expect(text.split('\n').filter((l) => /report\.(?:html|json)/iu.test(l))).toHaveLength(1);
    expect(formatSummary(report('passed'), { width: 120, color: false, html: false })).toContain(
      'Report: /work/app/reports/pw-perf/report.json\n',
    );
    const windows = report('passed');
    windows.configDir = 'C:\\work\\app';
    expect(formatSummary(windows, { width: 120, color: false })).toContain(
      'Report: C:/work/app/reports/pw-perf/report.html\n',
    );
  });

  test('a separator line over the terminal width comes first', () => {
    expect(formatSummary(report('passed'), { width: 60, color: false }).split('\n')[0]).toBe(
      '─'.repeat(60),
    );
  });

  test('truncateMiddle keeps the start and the end of a key', () => {
    expect(truncateMiddle('GET /api/abcdefghij', 10)).toBe('GET /…ghij');
    expect(truncateMiddle('short', 10)).toBe('short');
    expect(Array.from(truncateMiddle('x'.repeat(100), 30))).toHaveLength(30);
  });
});

describe('summary lines and one source of texts', () => {
  const line = (r: RunReport, label: string) =>
    describeRun(r).lines.find((l) => l.label === label)?.text;

  test('09-AC-70 Checked, Confirmation and Environment of the golden runs', () => {
    const failed = report('failed-run');
    expect(line(failed, 'Checked')).toBe(
      '10 endpoints: 7 compared with their usual time (2 detect only a slowdown of ×2 or more), 1 checked against its limits only, 1 new with the default limit 2000 ms, 1 not checked (too few responses).',
    );
    expect(line(failed, 'Confirmation')).toBe(
      '4 endpoints were slower than usual in the main pass → 2 confirmed in this run (3 of 3 passes), 2 not confirmed (probably chance).',
    );
    expect(line(failed, 'Environment')).toBe(
      'other endpoints ×1.07 compared with the thresholds run (limits adjusted).',
    );
    expect(line(report('confirmation-off'), 'Confirmation')).toBe(
      'off (run.confirm: false): 1 endpoint was slower than usual in this single pass; this only warns.',
    );
    expect(line(buildReport(smallRun({ durations: [[8, 200]] })), 'Confirmation')).toBe(
      'not needed: nothing was slower than usual in the main pass.',
    );
    const few = buildReport({ keys: { 'GET /a': { durations: [[8, 100]], entry: usual(100) } } });
    expect(line(few, 'Environment')).toBe(
      'not measured (fewer than 5 endpoints with a usual time).',
    );
    expect(describeRun(buildReport({ keys: {} })).lines).toEqual([
      { label: 'Checked', text: 'nothing was measured.' },
    ]);
    const step = { durations: [[8, 100]] as [number, number][], entry: usual(100) };
    const steps = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => [k, step]));
    expect(line(buildReport({ keys: { 'GET /a': step }, steps }), 'Checked')).toBe(
      '1 endpoint: 1 compared with its usual time · 6 steps: 6 compared with their usual time.',
    );
  });

  test('09-AC-68 the table shows describeKey().description and the box describeRun().reason', () => {
    const r = report('failed-run');
    const text = formatSummary(r, WIDE);
    const shown = rows(text, 'what changed').map((row) => row.split('|'));
    for (const [, key, description, result] of shown) {
      const aggregate = r.endpoints[key ?? ''];
      if (aggregate === undefined) throw new Error(`no key ${String(key)}`);
      const text = describeKey('api', aggregate, r);
      expect(description).toBe(text.description);
      expect(result).toBe(text.effect?.short);
    }
    const run = describeRun(r);
    expect(text).toContain(`${run.verdict}  ${run.reason} │`);
  });
});
