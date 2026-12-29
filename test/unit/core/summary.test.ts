// summary.md (19): golden files, the order and cutting of the blocks, the three size variants,
// escaping and privacy. GOLDEN_UPDATE=1 rewrites test/golden/summary/*.md (12-REQ-16); the diff must
// be reviewed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lexer } from 'marked';
import type { Token, Tokens } from 'marked';
import { describe, expect, test } from 'vitest';
import { formatSummary } from '../../../src/console/summary.ts';
import { describeRun, slowerRows, sortedChanges } from '../../../src/core/describe/index.ts';
import {
  MAX_SUMMARY_CHARS,
  buildJunitXml,
  buildSummaryMarkdown,
  codeSpan,
  escapeMarkdown,
  markCode,
  summaryMarker,
} from '../../../src/core/report/index.ts';
import type { Aggregate, Issue, RunReport } from '../../../src/core/types/index.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import {
  BUILD_URL,
  SUMMARY_CASES,
  golden,
  oversizedReport,
  summary,
  summaryInput,
} from './summary-fixtures.ts';

const DIR = join(GOLDEN_DIR, 'summary');
const update = process.env['GOLDEN_UPDATE'] === '1';
const DOCS = 'https://github.com/Meser6/playwright-performance-regression/blob/v';

function text(name: string): string {
  const input = SUMMARY_CASES[name]?.();
  if (input === undefined) throw new Error(name);
  return buildSummaryMarkdown(input);
}

/** Every token of a GFM document, nested ones too. */
function tokensOf(markdown: string): Token[] {
  const all: Token[] = [];
  const visit = (list: readonly Token[]): void => {
    for (const token of list) {
      all.push(token);
      if (token.type === 'table') {
        const t = token as Tokens.Table;
        for (const cell of [...t.header, ...t.rows.flat()]) visit(cell.tokens);
      } else if (token.type === 'list') {
        for (const item of (token as Tokens.List).items) visit(item.tokens);
      } else if ('tokens' in token && token.tokens !== undefined) visit(token.tokens);
    }
  };
  visit(lexer(markdown, { gfm: true }));
  return all;
}

const tables = (markdown: string): Tokens.Table[] =>
  tokensOf(markdown).filter((t): t is Tokens.Table => t.type === 'table');

/** Text as rendered, code spans included. */
function rendered(tokens: readonly Token[]): string {
  return tokens
    .map((t) => {
      if ('tokens' in t && t.tokens !== undefined) return rendered(t.tokens);
      const raw = t.type === 'html' || t.type === 'br' ? '' : 'text' in t ? (t.text as string) : '';
      return raw;
    })
    .join('');
}

/** Rendered text outside code spans. */
function outsideCode(markdown: string): string {
  return tokensOf(markdown)
    .filter((t) => (t.type === 'text' && !('tokens' in t)) || t.type === 'escape')
    .map((t) => ('text' in t ? (t.text as string) : ''))
    .join('\n');
}

const section = (markdown: string, heading: string): string =>
  markdown.split(/^(?=### )/mu).find((s) => s.startsWith(`### ${heading}`)) ?? '';

/** failed-run with `n` keys over their limit and `w` warnings that require action. */
function many(n: number, w: number): RunReport {
  const report = golden('console', 'failed-run.json');
  const slow = report.endpoints['GET /api/orders/:id'] as Aggregate;
  report.endpoints = Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `GET /api/slow/${String(i).padStart(2, '0')}`,
      structuredClone(slow),
    ]),
  );
  report.warnings = Array.from({ length: w }, (_, i): Issue => ({
    code: 'TESTS_NOT_INSTRUMENTED',
    message: `Warning ${String(i)}.`,
    hint: `Hint ${String(i)}.`,
  }));
  return report;
}

describe('summary.md golden files', () => {
  test('19-AC-01 each golden input gives its golden summary.md byte for byte, marker first', () => {
    if (update) mkdirSync(DIR, { recursive: true });
    for (const [name, input] of Object.entries(SUMMARY_CASES)) {
      const { report } = input();
      const actual = text(name);
      const file = join(DIR, `${name}.md`);
      if (update) writeFileSync(file, actual);
      expect(existsSync(file), file).toBe(true);
      expect(actual, name).toBe(readFileSync(file, 'utf8'));
      expect(actual.split('\n', 1)[0], name).toBe(
        `<!-- pw-perf-summary:${report.mode}:${report.env ?? '-'} -->`,
      );
      expect(actual.endsWith('\n') && !actual.endsWith('\n\n'), name).toBe(true);
      expect(actual, name).not.toMatch(/\n{3}|undefined|null|NaN/u);
    }
  });

  test('19-AC-01 a GFM parser reads every table with the same number of columns in every row', () => {
    let found = 0;
    for (const name of Object.keys(SUMMARY_CASES)) {
      for (const table of tables(text(name))) {
        found += 1;
        for (const row of table.rows) expect(row, name).toHaveLength(table.header.length);
        // No cell of a row is empty: a wrong split would leave the last ones empty.
        for (const row of table.rows) {
          expect(
            row.every((cell) => rendered(cell.tokens).trim() !== ''),
            name,
          ).toBe(true);
        }
      }
    }
    expect(found).toBeGreaterThan(8);
  });

  test('19-REQ-03 the text is deterministic and does not change the report', () => {
    const input = summaryInput(golden('console', 'failed-run.json'));
    const before = JSON.stringify(input.report);
    expect(buildSummaryMarkdown(input)).toBe(buildSummaryMarkdown(input));
    expect(JSON.stringify(input.report)).toBe(before);
  });

  test('19-AC-02 the phrases equal the console and junit.xml, the heading has the reason of the box', () => {
    const report = golden('console', 'failed-run.json');
    const markdown = summary(report);
    const rows = slowerRows(report);
    const [table] = tables(section(markdown, 'What got slower'));
    const shown = (table as Tokens.Table).rows.map((row) =>
      row.map((cell) => rendered(cell.tokens)),
    );
    expect(shown.map((cells) => cells[1])).toEqual(rows.map((row) => row.key));
    expect(shown.map((cells) => cells[2])).toEqual(rows.map((row) => row.text.description));
    const failed = rows.filter((row) => row.failed.length > 0);
    expect(failed.length).toBeGreaterThan(2);
    const xml = buildJunitXml(report)
      .replace(/&gt;/gu, '>')
      .replace(/&quot;/gu, '"');
    const console = formatSummary(report, { width: 400, color: false });
    for (const row of failed) {
      expect(console).toContain(row.text.description);
      expect(xml).toContain(row.text.description);
    }
    const { reason, verdict } = describeRun(report);
    expect(markdown).toContain(`\n## ❌ Performance: ${verdict} — ${reason}\n`);
    expect(console).toContain(reason);
  });

  test('19-AC-03 thresholds of 1.x: the first entry and a quote under the heading', () => {
    const report = SUMMARY_CASES['legacy-1x']?.().report as RunReport;
    const outdated = report.warnings.filter((w) => w.code === 'THRESHOLDS_METHOD_OUTDATED');
    expect(outdated).toHaveLength(1);
    report.warnings = [
      ...Array.from({ length: 60 }, (_, i) => ({
        code: 'RUN_PASS_FAILED',
        message: `No. ${String(i)}`,
        hint: String(i),
      })),
      ...report.warnings,
    ];
    const markdown = summary(report);
    const first = section(markdown, '⚠️ Requires action').split('\n- ')[1] ?? '';
    expect(first).toMatch(/^\*\*THRESHOLDS_METHOD_OUTDATED\*\*: Version 2\.0 learns/u);
    expect(first).toContain(
      `[Docs](${DOCS}2.0.0/docs/troubleshooting.md#thresholds_method_outdated)`,
    );
    expect(markdown.split('\n').slice(2, 5)).toEqual([
      expect.stringMatching(/^## ✅ Performance: PASSED/u),
      '',
      '> ⚠️ Thresholds from 1.x: compared with an approximate usual time for information only until you derive them again: `PW_PERF_MODE=thresholds npm run e2e:qa`',
    ]);
  });

  test('19-AC-04 at most 20 rows and 10 warnings, the rest counted with where it is', () => {
    const report = many(30, 15);
    const markdown = summary(report);
    const slower = section(markdown, 'What got slower (30)');
    expect(tables(slower)[0]?.rows).toHaveLength(20);
    expect(slower).toContain('\n\n… and 10 more (see the HTML report)\n');
    const action = section(markdown, '⚠️ Requires action (15)');
    expect(action.match(/^- \*\*/gmu)).toHaveLength(10);
    expect(action).toContain('\n- … and 5 more (see the HTML report)\n');
    const json = summary(report, { html: false });
    expect(json).toContain('… and 10 more (see report.json)');
    expect(json).toContain('- … and 5 more (see report.json)');
    expect(json).not.toContain('HTML report');
    expect(json).toContain('Full report: `reports/pw-perf/report.json` ·');
  });

  test('19-AC-05 1000 keys of 2000 characters: at most 60,000 units, tables closed, no mentions', () => {
    const markdown = summary(oversizedReport());
    expect(markdown.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(markdown).toContain('… and 995 more (see the HTML report)');
    const [table] = tables(markdown);
    expect(table?.header).toHaveLength(4);
    expect(table?.rows).toHaveLength(5);
    for (const row of (table as Tokens.Table).rows) {
      expect(row).toHaveLength(4);
      expect(row[1]?.tokens.map((t) => t.type)).toEqual(['codespan']);
      expect(rendered(row[3]?.tokens ?? [])).toBe('fails the run');
    }
    const outside = outsideCode(markdown);
    expect(outside).not.toMatch(/@team|<img|#12|:\/\//u);
    const html = tokensOf(markdown).filter((t) => t.type === 'html');
    for (const t of html) expect(t.raw.trim()).toMatch(/^(?:<br>|<\/?sub>|<!-- .* -->)/u);
  });

  test('19-REQ-09 the minimal variant: verdict, meta, Next, Checked, a notice and the footer', () => {
    const report = golden('console', 'failed-run.json');
    report.ci = { ...report.ci, branch: 'b'.repeat(70_000) } as RunReport['ci'];
    const markdown = summary(report);
    expect(markdown.length).toBeLessThan(5000);
    expect(markdown.split('\n\n').map((b) => b.slice(0, 12))).toEqual(
      [
        '<!-- pw-perf',
        'playwright-p',
        '**Next:** `G',
        '**Checked:**',
        'Details were',
        '<sub>Full re',
      ].toSpliced(1, 0, '## ❌ Perform'),
    );
    expect(markdown).toContain('Details were too long for this summary: see the HTML report.');
  });

  test('19-AC-06 no addresses but the CI run and the documentation, no test titles, no absolute paths', () => {
    const raw = golden('run-report', 'valid', 'raw-urls-and-extra-percentile.json');
    expect(JSON.stringify(raw)).toMatch(/"url":"https?:/u);
    const reports: [string, string, RunReport][] = Object.entries(SUMMARY_CASES).map(
      ([name, input]) => [name, text(name), input().report],
    );
    reports.push(['raw-urls', summary(raw), raw]);
    const failing = golden('console', 'failed-run.json');
    failing.toolErrors = [
      {
        code: 'HTML_RENDER_FAILED',
        message: `The HTML report could not be rendered: Error: boom\n    at render (${failing.configDir}/node_modules/x.js:1:2)\n    at /root/y.js:3:4`,
        hint: `Look at ${failing.configDir}/reports/pw-perf.`,
      },
    ];
    reports.push(['stack', summary(failing), failing]);
    expect(summary(failing)).toContain('Error: boom<br>\n  Hint: Look at reports/pw-perf.');
    for (const [name, markdown, report] of reports) {
      const addresses = markdown.match(/https?:\/\/[^\s)`]*/gu) ?? [];
      const own = [report.ci?.buildUrl ?? BUILD_URL, 'https://example.com/'];
      for (const url of addresses) {
        // example.com: the code span of a message in `oversized`.
        expect(url.startsWith(DOCS) || own.some((u) => url.startsWith(u)), `${name} ${url}`).toBe(
          true,
        );
      }
      expect(markdown, name).not.toContain(report.configDir);
      for (const a of Object.values(report.endpoints)) {
        for (const s of a.slowest) expect(markdown, name).not.toContain(s.test.title);
      }
    }
  });

  test('19-AC-12 a link to the glossary under "What got slower", only with that table', () => {
    const link =
      '<sub>[What "usually", "limit" and "confirmed" mean](https://github.com/Meser6/playwright-performance-regression/blob/v2.0.0/docs/performance-testing-101.md#glossary)</sub>';
    const failed = text('failed-run');
    expect(section(failed, 'What got slower')).toContain(`|\n\n${link}\n`);
    expect(failed.split(link)).toHaveLength(2);
    const link0 = (md: string): boolean => md.includes('performance-testing-101.md');
    for (const name of ['passed', 'thresholds-new', 'thresholds-updated', 'tool-error']) {
      expect(link0(text(name)), name).toBe(false);
    }
    const dev = golden('console', 'failed-run.json');
    dev.tool.version = 'dev';
    expect(link0(summary(dev))).toBe(false);
  });

  test('19-AC-10 a merged run: the shards in the meta line, the slowest shard in Environment', () => {
    const report = golden('console', 'failed-run.json');
    report.shards = golden('run-report', 'valid', 'merged.json').shards;
    report.evaluation.environment = report.evaluation.environment.map((e) => ({ ...e, shard: 1 }));
    const markdown = summary(report);
    expect(markdown).toContain(' · mode: test · merged from 2 shards · ');
    expect(markdown).toMatch(/\n\*\*Environment:\*\* other endpoints ×[\d.]+ \(slowest shard\) /u);
  });

  test('19-AC-11 a thresholds run: a sentence per file, at most 10 changes in order, the diff file', () => {
    const input = SUMMARY_CASES['thresholds-updated']?.();
    const file = input?.files[0];
    if (input === undefined || file === undefined) throw new Error('no file');
    // 12 changes: the new key with other names.
    const added = file.diff.keys.filter((k) => k.category === 'added');
    const diff = {
      ...file.diff,
      keys: [
        ...file.diff.keys,
        ...Array.from({ length: 5 }, (_, i) => ({ ...added[0], key: `GET /api/new/${String(i)}` })),
      ] as typeof file.diff.keys,
    };
    const markdown = buildSummaryMarkdown({ ...input, files: [{ path: file.path, diff }] });
    expect(markdown).toContain('\n## ✅ Performance thresholds derived\n');
    expect(markdown).toMatch(
      /\n### Thresholds file `pw-perf-thresholds\.json` \(updated\)\n\n3 endpoints slower, 3 faster, .* — review the diff before you commit\.\n/u,
    );
    const [table] = tables(markdown);
    const keys = sortedChanges(diff).map((k) => k.key);
    expect(table?.rows.map((row) => rendered(row[1]?.tokens ?? []))).toEqual(keys.slice(0, 10));
    expect(keys).toHaveLength(12);
    expect(markdown).toContain('… and 2 more changes (see thresholds-diff.md)');
    expect(markdown).toContain(
      ' · diff: thresholds-diff.md · playwright-performance-regression 2.0.0</sub>',
    );
    expect(markdown).not.toContain('What got slower');
    expect(markdown).not.toContain('**Checked:**');
  });

  test('19-REQ-11 headings of a thresholds run: temporary, not written, written with another error', () => {
    const input = SUMMARY_CASES['thresholds-new']?.();
    if (input === undefined) throw new Error('no input');
    expect(buildSummaryMarkdown({ ...input, setupCheck: true })).toContain(
      '\n## ✅ Performance thresholds derived (temporary, setup check)\n',
    );
    const error = (code: string): RunReport => ({
      ...input.report,
      toolErrors: [{ code, message: 'It failed.' }],
      evaluation: { ...input.report.evaluation, status: 'error' },
    });
    const reason = '1 tool error; the performance result is not trustworthy';
    expect(
      buildSummaryMarkdown({ ...input, report: error('THRESHOLDS_SOURCE_INCOMPLETE'), files: [] }),
    ).toContain(`\n## ❌ Performance thresholds not written — ${reason}\n`);
    expect(buildSummaryMarkdown({ ...input, report: error('THRESHOLDS_WRITE_FAILED') })).toContain(
      'thresholds not written —',
    );
    expect(buildSummaryMarkdown({ ...input, report: error('HTML_WRITE_FAILED') })).toContain(
      `\n## ❌ Performance thresholds derived with errors — ${reason}\n`,
    );
  });
});

describe('summary.md formatting', () => {
  test('19-REQ-04 the blocks of a failed run in order; the footer links the run', () => {
    const markdown = text('failed-run');
    const at = [
      '<!-- pw-perf-summary:test:qa -->',
      '## ❌ Performance: FAILED',
      'mode: test · env: `qa`',
      '**Next:**',
      '### What got slower',
      '### New endpoints (1)',
      '### ⚠️ Requires action (1)',
      '**Checked:**',
      '**Confirmation:**',
      '**Environment:**',
      '**Muted:** `POST /api/reports/export` until 2026-12-31',
      'ℹ️ **Information (3):**',
      `<sub>Full report: report.html in the CI artifacts of [this run](${BUILD_URL})`,
    ].map((part) => markdown.indexOf(part));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  test('19-REQ-05 unresolved and unconfirmed keys follow the failed ones', () => {
    const markdown = text('failed-run');
    const marks = (tables(markdown)[0] as Tokens.Table).rows.map((row) =>
      rendered(row[0]?.tokens ?? []),
    );
    expect(marks).toEqual(['❌', '❌', '⚠️', 'ℹ️', 'ℹ️']);
    expect(markdown).toMatch(
      /1 of 2 passes, not confirmed.*\| not confirmed \(probably chance\) \|/u,
    );
  });

  test('19-REQ-07 code spans: longer delimiters, pipes in tables, control characters', () => {
    expect(codeSpan('GET /a')).toBe('`GET /a`');
    expect(codeSpan('a`b``c')).toBe('```a`b``c```');
    expect(codeSpan('`a')).toBe('`` `a ``');
    expect(codeSpan('a|b')).toBe('`a|b`');
    expect(codeSpan('a|b', true)).toBe('`a\\|b`');
    expect(codeSpan('a\\|b', true)).toBe('`a\\\\\\|b`');
    expect(codeSpan('a\\\\|b', true)).toBe('`a\\\\\\|b`');
    expect(codeSpan('a\u0000\u001bb\nc\td')).toBe('`ab c d`');
    expect(codeSpan(' ')).toBe('');
  });

  test('19-REQ-07 escapeMarkdown escapes markup, entities and line breaks', () => {
    expect(escapeMarkdown('*a* _b_ [c](d) <e> `f` |g| #h ~i~ \\j &#64;k')).toBe(
      '\\*a\\* \\_b\\_ \\[c\\](d) \\<e\\> \\`f\\` \\|g\\| \\#h \\~i\\~ \\\\j \\&\\#64;k',
    );
    expect(escapeMarkdown('a\r\nb\tc\u0007')).toBe('a b c');
  });

  test('19-REQ-07 mentions, references and links in messages are code; keys and commands too', () => {
    const report = many(1, 0);
    report.steps = {};
    const item = (message: string, hint?: string): string => {
      report.warnings = [
        { code: 'RUN_PASS_FAILED', message, ...(hint === undefined ? {} : { hint }) },
      ];
      return section(summary(report), '⚠️ Requires action').split('\n\n')[1] ?? '';
    };
    expect(item('ping @team about #123, www.evil.example or https://evil.example/x!')).toContain(
      ': ping `@team` about `#123,` `www.evil.example` or `https://evil.example/x!`<br>',
    );
    expect(item('a&#64;b <img src=x> a_b &lt;')).toContain(
      ': `a&#64;b` \\<img src=x\\> a\\_b \\&lt;<br>',
    );
    expect(item('Slow: GET /api/slow/00, GET /api/slow/00x.')).toContain(
      'Slow: `GET /api/slow/00`, GET /api/slow/00x.',
    );
    expect(
      item('x', 'Run PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 <your test command>. Or `npm test`.'),
    ).toContain(
      'Hint: Run `PW_PERF_MODE=thresholds PW_PERF_PRUNE=1 <your test command>`. Or `npm test`.<br>',
    );
    expect(item('x', `See ${DOCS}2.0.0/docs/upgrading.md#from-1x-to-20.`)).toContain(
      `See [docs/upgrading.md](${DOCS}2.0.0/docs/upgrading.md#from-1x-to-20).<br>`,
    );
    expect(item(`forged ${'\u0002'}@x${'\u0003'}`)).toContain('forged `@x`');
  });

  test('19-REQ-07 Next: marks the key and the command as code', () => {
    const report = many(1, 0);
    report.evaluation.status = 'failed';
    expect(summary(report)).toMatch(
      /\*\*Next:\*\* `GET \/api\/slow\/00` was slower .* again: `PW_PERF_MODE=thresholds npm run e2e:qa`\n/u,
    );
    expect(markCode('a\u0003b')).toBe('\u0002ab\u0003');
  });

  test('19-REQ-08 the footer without a CI run: a relative path, never an absolute one', () => {
    const report = golden('console', 'failed-run.json');
    const footer = (dir: string | undefined, buildUrl: string | null = null): string => {
      report.ci = report.ci === null ? null : { ...report.ci, buildUrl };
      report.config = { ...report.config, report: dir === undefined ? {} : { dir } };
      return summary(report).split('\n').at(-2) ?? '';
    };
    expect(footer('reports/pw-perf')).toContain('Full report: `reports/pw-perf/report.html` ·');
    expect(footer('./out\\perf/')).toContain('`out/perf/report.html`');
    expect(footer('/home/me/out')).toContain('Full report: `report.html` ·');
    expect(footer('C:\\out')).toContain('Full report: `report.html` ·');
    expect(footer('out', 'javascript:alert(1)')).toContain('`out/report.html`');
    expect(footer('out', 'https://ci.example/a)b')).toContain('`out/report.html`');
    expect(footer('out', `https://ci.example/${'a'.repeat(2000)}`)).toContain('`out/report.html`');
    expect(footer('out', 'https://ci.example/1')).toContain('[this run](https://ci.example/1)');
  });

  test('19-REQ-04 the marker has a dash without an environment', () => {
    expect(summaryMarker('test', null)).toBe('<!-- pw-perf-summary:test:- -->');
    expect(summaryMarker('thresholds', 'qa')).toBe('<!-- pw-perf-summary:thresholds:qa -->');
  });
});

describe('steps with several time modes in summary.md (D-76)', () => {
  /** The section "Requires action" up to the next heading or block. */
  function action(markdown: string): string {
    const start = markdown.indexOf('### ⚠️ Requires action');
    return markdown.slice(start, markdown.indexOf('\n\n**', start) + 1 || undefined);
  }

  test('19-AC-13 the step row has its note and Requires action the warning with Hint and Docs', () => {
    const md = text('step-outside-requests');
    expect(md).toContain(
      '| ❌ | `Add offer` | median: usually 4920 ms, limit 5412 ms → 12900 ms (×2.6; 3 of 3 passes); endpoints of its tests as usual | fails the run |',
    );
    const section = action(md);
    expect(section).toContain('- **EVAL_STEP_OUTSIDE_REQUESTS**: Step "`Add offer`" got slower');
    expect(section).toContain("Hint: If the step's time depends on test data");
    expect(section).toContain(
      `[Docs](${DOCS}2.0.0/docs/troubleshooting.md#eval_step_outside_requests)`,
    );
  });

  test('19-AC-13 a thresholds run with a step of two times has THRESHOLDS_MULTIMODAL in Requires action', () => {
    const section = action(text('thresholds-multimodal'));
    expect(section).toContain(
      '- **THRESHOLDS_MULTIMODAL**: 1 step took clearly different times in different passes of this run: "A" (about 870 ms or about 1878 ms).',
    );
    expect(section).toContain(`[Docs](${DOCS}2.0.0/docs/troubleshooting.md#thresholds_multimodal)`);
  });
});

describe('a confirmed regression beside an unresolved confirmation in summary.md (19-REQ-19, D-81)', () => {
  test('19-AC-16 G19: FAILED header with the suffix, the entry under Requires action, no Errors', () => {
    const md = text('confirmation-incomplete');
    expect(md).toContain(
      '## ❌ Performance: FAILED — 1 endpoint too slow; 1 endpoint could not be confirmed',
    );
    expect(md).not.toContain('### ❌ Errors');
    const action = md.slice(md.indexOf('### ⚠️ Requires action ('));
    expect(action).toContain('- **EVAL_CONFIRMATION_INCOMPLETE**: 1 endpoint slower than usual');
    expect(action).toContain('Hint: If this test fails only sometimes');
    expect(action).toContain(
      `[Docs](${DOCS}2.0.0/docs/troubleshooting.md#eval_confirmation_incomplete)`,
    );
    const orders = md.indexOf('| ❌ | `GET /api/orders/:id` |');
    const equipment = md.indexOf('| ℹ️ | `GET /api/equipment/:id` |');
    expect(orders).toBeGreaterThan(0);
    expect(equipment).toBeGreaterThan(orders);
    const error = text('confirmation-incomplete-error');
    expect(error).toContain('## ❌ Performance: ERROR — slowdowns could not be confirmed');
    expect(error).toContain('### ❌ Errors (1)');
  });
});

describe('20-AC-08 summary.md of a measure-only run (20-REQ-11)', () => {
  test('20-AC-08 headings, tables, Measured and the next step', () => {
    const markdown = text('measure');
    const blocks = markdown.split('\n\n').map((b) => b.split('\n')[0]);
    expect(blocks[0]).toBe('<!-- pw-perf-summary:measure:- -->');
    expect(blocks[1]).toBe(
      '## ℹ️ Performance measured — 12 endpoints and 2 steps; not compared with thresholds',
    );
    expect(markdown).toContain(
      '**Next:** to catch slowdowns, learn the usual times first: `PW_PERF_MODE=thresholds',
    );
    expect(markdown).toContain(
      '### Slowest endpoints\n\n| Endpoint | Median | p95 | Calls | Failed |',
    );
    expect(markdown).toContain('### Slowest steps\n\n| Step | Median | p95 | Calls |');
    expect(markdown).toContain('… and 1 more in the report');
    expect(markdown).toContain('**Measured:** 12 endpoints (94 calls) · 2 steps (16 calls).');
    expect(markdown.replace(/\*\*Next:.*/u, '')).not.toMatch(/slower|limit|usual/iu);

    expect(text('measure-nothing')).toContain(
      '## ⚠️ Nothing measured — no requests or steps were recorded',
    );
    expect(text('measure-error')).toContain('## ❌ Performance: ERROR — ');
  });

  test('20-AC-08 the minimal variant has the Measured line and no tables', () => {
    const report = golden('console', 'measure.json');
    report.ci = { ...report.ci, branch: 'b'.repeat(70_000) } as RunReport['ci'];
    const minimal = summary(report);
    expect(minimal).toContain('Details were too long for this summary');
    expect(minimal).toContain('**Measured:** 12 endpoints');
    expect(minimal).not.toContain('| Endpoint |');
  });
});
