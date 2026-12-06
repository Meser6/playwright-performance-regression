// Visual design of the HTML report (11, chapter 8a, D-36): colour tokens and their contrast, the
// layout parts of the full-run golden page, the icon sprite, empty states and warnings.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { RunReport } from '../../../src/core/types/index.ts';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { ICON_NAMES } from '../../../src/html/icons.ts';
import { ROW_GROUP } from '../../../src/html/context.ts';
import { GOLDEN_DIR } from '../../contract/golden.ts';
import { HTML_PAGE, fullRun, readCase, stepsRun } from './fixtures.ts';

const CSS = readFileSync(
  join(import.meta.dirname, '../../../src/html/template/styles.css'),
  'utf8',
);

/** Custom properties of the first `:root { … }` after `from` in the stylesheet. */
function tokens(from: number): Record<string, string> {
  const start = CSS.indexOf(':root {', from);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/gu)].map((m) => [m[1], (m[2] ?? '').trim()]),
  );
}

const LIGHT = tokens(0);
const DARK = tokens(CSS.indexOf('@media screen and (prefers-color-scheme: dark)'));

/** The token table of 11-REQ-48: name → [light, dark]. */
const TABLE: Record<string, [string, string]> = {
  '--bg': ['#f6f7f9', '#0b0d12'],
  '--surface': ['#ffffff', '#12151c'],
  '--sunken': ['#f1f3f6', '#0e1117'],
  '--line': ['#e4e7ec', '#232836'],
  '--line-2': ['#d0d5dd', '#323949'],
  '--fg': ['#101828', '#e7e9ef'],
  '--fg-2': ['#475467', '#a9b0bf'],
  '--fg-3': ['#5d6979', '#8e97a8'],
  '--accent': ['#4f46e5', '#8b93ff'],
  '--ok': ['#067647', '#47cd89'],
  '--ok-soft': ['#e6f6ee', '#0f2a1f'],
  '--ok-mark': ['#079455', '#2fbf71'],
  '--warn': ['#a14c05', '#fdb022'],
  '--warn-soft': ['#fef4e4', '#2e2210'],
  '--warn-mark': ['#d06306', '#f79009'],
  '--bad': ['#b42318', '#f97066'],
  '--bad-mark': ['#d92d20', '#f04438'],
  '--bad-soft': ['#fef3f2', '#2d1214'],
  '--mute': ['#5d6979', '#98a2b3'],
  '--mute-soft': ['#eef0f3', '#1c212b'],
  '--mute-mark': ['#7a8494', '#667085'],
  '--bar': ['#848ea0', '#6b7589'],
  '--track': ['#eceef2', '#1f2430'],
};

/** Relative luminance of a #rrggbb colour (WCAG 2.1). */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe('tokens and contrast (11-REQ-48)', () => {
  test('11-AC-33 every token of the table is defined in both themes with its value', () => {
    for (const [name, [light, dark]] of Object.entries(TABLE)) {
      expect(LIGHT[name], `${name} light`).toBe(light);
      expect(DARK[name], `${name} dark`).toBe(dark);
    }
  });

  test('11-AC-33 text pairs reach 4.5:1 and marks 3:1 in both themes', () => {
    const failures: string[] = [];
    for (const [theme, t] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      const v = (name: string) => t[name] ?? LIGHT[name] ?? '';
      const check = (fg: string, bg: string, min: number) => {
        const ratio = contrast(v(fg), v(bg));
        if (ratio < min) failures.push(`${theme} ${fg} on ${bg}: ${ratio.toFixed(2)}`);
      };
      for (const text of ['--bad', '--fg-2', '--fg-3', '--ok', '--warn', '--accent']) {
        check(text, '--surface', 4.5);
        check(text, '--bg', 4.5);
      }
      check('--bad', '--bad-soft', 4.5);
      check('--ok', '--ok-soft', 4.5);
      check('--warn', '--warn-soft', 4.5);
      check('--accent', '--accent-soft', 4.5);
      check('--mute', '--mute-soft', 4.5);
      for (const mark of ['--bad-mark', '--ok-mark', '--warn-mark', '--mute-mark', '--bar']) {
        check(mark, '--surface', 3);
      }
      // Chips, tokens and method badges; table heads; a selected row (11-REQ-51, 11-REQ-54).
      check('--fg-2', '--sunken', 4.5);
      check('--fg-3', '--sunken', 4.5);
      for (const text of ['--fg-2', '--fg-3']) check(text, '--hover', 4.5);
      check('--fg-3', '--accent-soft', 4.5);
      check('--fg-2', '--line', 4.5);
    }
    expect(failures).toEqual([]);
  });

  test('11-AC-33 the stylesheet has no colour values outside the token definitions', () => {
    const rules = CSS.replace(/\/\*.*?\*\//gsu, '').replace(/:root \{[^}]*\}/gu, '');
    expect(rules.match(/#[0-9a-f]{3,8}\b/giu) ?? []).toEqual([]);
    // Only translucent shades (the backdrop of the dialog) besides tokens.
    for (const m of rules.matchAll(/(?:rgba?|hsla?)\([^)]*\)/gu)) {
      expect(m[0], m[0]).toMatch(/\/\s*\d+%?\)$/u);
    }
  });
});

describe('colour rules (11-REQ-70)', () => {
  const rules = CSS.replace(/\/\*.*?\*\//gsu, '');

  test('11-AC-50 no gradients, no card shadows, no method colours, no pills in the stylesheet', () => {
    expect(rules).not.toMatch(/linear-gradient|radial-gradient/u);
    expect(/(?:^|\})\s*\.card \{[^}]*\}/u.exec(rules)?.[0]).not.toContain('box-shadow');
    expect(rules).not.toMatch(/\.(?:GET|POST|PUT|PATCH|DELETE|pill|kpi|vio|meter)\b/u);
    expect(rules).not.toMatch(/\bmeter\b/u);
  });

  test('11-AC-50 the status colours are used only by the elements of the table', () => {
    const users = (token: string): string[] =>
      [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
        .filter((m) => (m[2] ?? '').includes(`var(${token}`))
        .map((m) => (m[1] ?? '').trim().replace(/\s+/gu, ' '));
    expect(users('--bad')).toEqual([
      '.c-bad',
      '.hero.failed',
      '.failed .status',
      '.n.bad',
      'tr.blocking > :first-child',
      '.s-bad',
      '.wf .we rect, .wf g path',
      '.rt tr.blocking',
    ]);
    expect(users('--warn')).toEqual(['.c-warn', '.act', '.envb', '.s-warn', '.wf .ww rect']);
    expect(users('--ok')).toEqual(['.c-ok']);
    for (const soft of ['--ok-soft', '--warn-soft', '--mute-soft']) expect(users(soft)).toEqual([]);
  });
});

describe('row classes (11-REQ-73)', () => {
  test('11-AC-58 a class of a table row is styled only together with tr', () => {
    const rules = CSS.replace(/\/\*.*?\*\//gsu, '');
    const selectors = [...rules.matchAll(/([^{}]+)\{/gu)].map((m) => (m[1] ?? '').trim());
    const pages = readdirSync(HTML_PAGE).filter((f) => f.endsWith('.html'));
    const rows = new Set<string>(Object.keys(ROW_GROUP));
    for (const page of pages) {
      const text = readFileSync(join(HTML_PAGE, page), 'utf8');
      for (const m of text.matchAll(/<tr\b[^>]*\bclass="([^"]+)"/gu)) {
        for (const c of (m[1] ?? '').split(/\s+/u)) rows.add(c);
      }
    }
    expect(rows).toContain('info');
    const loose: string[] = [];
    for (const c of rows) {
      const any = new RegExp(`(.?.?)\\.${c}(?![\\w-])`, 'gu');
      for (const s of selectors) {
        for (const m of s.matchAll(any)) if (m[1] !== 'tr') loose.push(s);
      }
    }
    expect(loose).toEqual([]);
  });
});

describe('layout (11-REQ-49 – 11-REQ-55)', () => {
  const page = readFileSync(join(HTML_PAGE, 'full-run.html'), 'utf8');

  test('11-AC-34 app bar chips, the verdict card and its meta line, no KPI strip', () => {
    const bar = /<header class="appbar">.*?<\/header>/su.exec(page)?.[0] ?? '';
    for (const icon of ['env', 'play', 'clock', 'branch']) {
      expect(bar, icon).toContain(`<use href="#i-${icon}"/>`);
    }
    expect(bar).toContain('env <b>qa</b>');
    expect(bar).toContain('mode <b>test</b>');
    expect(bar).toContain('<b>main</b> @ abc123');
    expect(bar).toContain('<span class="sr">Run ID </span>run-1</span>');
    expect(page).toContain('<section class="card hero failed" aria-labelledby="vh">');
    for (const part of ['<h1 class="status"', '<p class="reason">', '<p class="next">']) {
      expect(page, part).toContain(part);
    }
    expect(page).toContain('<dl class="vl"><dt>Checked:</dt>');
    expect(page).toContain('<p class="vmeta">Tests: ');
    expect(page).not.toMatch(/class="kpi|<article|<meter/u);
  });

  test('11-AC-34 sections of Overview, ranking switch, row classes, table footer and width classes', () => {
    const failed = readFileSync(join(HTML_PAGE, 'failed-run.html'), 'utf8');
    const parts = [
      'What got slower (5)',
      'New endpoints (1)',
      'Requires action (1)',
      'Information (3)',
      '<summary>More from this run',
      'data-rank="slowest"',
    ].map((t) => failed.indexOf(t));
    expect(parts).not.toContain(-1);
    expect([...parts].sort((a, b) => a - b)).toEqual(parts);
    expect(failed).toContain('<tr class="unconfirmed"><th scope="row" class="k">');
    const steps = renderHtmlReport(stepsRun());
    expect(steps).toMatch(
      /<div class="toggle js-only" role="group" aria-label="Key kind in the rankings" data-kinds="" hidden><button type="button" aria-pressed="true" data-k="api">Endpoints<\/button><button type="button" aria-pressed="false" data-k="step">Steps<\/button><\/div>/u,
    );
    expect(page).toContain('<tr class="blocking"><th scope="row" class="k">');
    expect(page).toContain(
      '<p class="tfoot">All times in ms. Median: main pass. p95 is for information only.</p>',
    );
    // Time cells of key tables are whole ms without a unit.
    const row = /<tr class="pass">(.*?)<\/tr>/su.exec(page)?.[1] ?? '';
    expect(row).not.toMatch(/\d ms</u);
    expect(page).toMatch(/class="(?:s-\w+ )?w-\d{1,3}"/u);
    for (const m of page.matchAll(/\bw-(\d+)\b/gu)) expect(Number(m[1]) % 5).toBe(0);
    expect(page.replace(/"[^"]*"/gu, '""')).not.toMatch(/<[a-z]+\s[^>]*\sstyle=/u);
  });
});

describe('icons (11-REQ-59)', () => {
  test('11-AC-35 every <use> points to a symbol of the sprite; icon-only buttons have a name', () => {
    const symbols = new Set(ICON_NAMES.map((n) => `i-${n}`));
    for (const name of ['full-run', 'empty-run', 'migrated-v1', 'no-thresholds-files']) {
      const page = readFileSync(join(HTML_PAGE, `${name}.html`), 'utf8');
      const defined = new Set([...page.matchAll(/<symbol id="([^"]+)"/gu)].map((m) => m[1]));
      expect(defined, name).toEqual(symbols);
      for (const m of page.matchAll(/<use href="#(i-[^"]+)"/gu)) {
        expect(defined.has(m[1]), `${name}: ${m[1] ?? ''}`).toBe(true);
      }
      // Buttons whose only content is an icon carry aria-label.
      for (const m of page.matchAll(
        /<button([^>]*)>(<svg class="i"[^>]*><use[^>]*\/><\/svg>)<\/button>/gu,
      )) {
        expect(m[1], name).toMatch(/aria-label="[^"]+"/u);
      }
      expect(page, name).not.toMatch(/@font-face|<img|url\(/u);
    }
  });
});

describe('logo (11-REQ-49, v4 E3)', () => {
  test('11-AC-39 a stopwatch logo in the header and as a data: favicon, no external files', () => {
    const page = readFileSync(join(HTML_PAGE, 'full-run.html'), 'utf8');
    const header = /<header[^>]*>.*?<\/header>/su.exec(page)?.[0] ?? '';
    const logos = [...header.matchAll(/<svg class="logo"[^>]*>.*?<\/svg>/gsu)].map((m) => m[0]);
    expect(logos).toHaveLength(1);
    expect(logos[0]).toContain('aria-hidden="true"');
    expect(logos[0]).toContain('<circle');
    const head = /<head>.*?<\/head>/su.exec(page)?.[0] ?? '';
    const icons = [...head.matchAll(/<link rel="icon"[^>]*href="([^"]+)"/gu)].map((m) => m[1]);
    expect(icons).toHaveLength(1);
    expect(icons[0]).toMatch(/^data:image\/svg\+xml,%3Csvg%20/u);
    expect(decodeURIComponent((icons[0] ?? '').slice('data:image/svg+xml,'.length))).toContain(
      '<circle cx="12" cy="14" r="8.5"',
    );
    // Nothing is loaded from a file: every <link> and src is a data: URI; the CSP is unchanged.
    for (const m of page.matchAll(/<link[^>]*\shref="([^"]*)"|\ssrc="([^"]*)"/gu)) {
      expect(m[1] ?? m[2], m[0]).toMatch(/^data:/u);
    }
    expect(page.replaceAll('&#39;', "'")).toMatch(
      /content="default-src 'none'; script-src 'sha256-[^']+'; style-src 'sha256-[^']+'; img-src data:"/u,
    );
  });
});

describe('empty states and warnings (11-REQ-45, 11-REQ-58)', () => {
  test('11-AC-36 the empty run has the empty-state block; filters have their empty state', () => {
    const page = readFileSync(join(HTML_PAGE, 'empty-run.html'), 'utf8');
    expect(page).toContain(
      '<div class="empty"><span class="ei"><svg class="i" aria-hidden="true"><use href="#i-inbox"/></svg></span><h3>No requests or steps were recorded</h3>',
    );
    expect(readFileSync(join(HTML_PAGE, 'full-run.html'), 'utf8')).toContain(
      '<div class="empty sm" data-none hidden><svg class="i" aria-hidden="true"><use href="#i-search"/></svg><p>No keys match the filters</p><button type="button" class="btn sm" data-reset>Reset</button></div>',
    );
  });

  test('11-AC-36 Warnings: tool errors before warnings, each with code, message, hint and ×N', () => {
    const report: RunReport = readCase(
      join(GOLDEN_DIR, 'run-report', 'valid', 'empty-run.json'),
    ).input;
    report.warnings = [{ code: 'W_ONE', message: 'warn msg', hint: 'warn hint', count: 3 }];
    report.toolErrors = [{ code: 'E_ONE', message: 'error msg', hint: 'error hint' }];
    const page = renderHtmlReport(report);
    const start = page.indexOf('<section class="panel" id="tab-warnings"');
    const panel = page.slice(start, page.indexOf('<section class="panel"', start + 1));
    const entries = [...panel.matchAll(/<li>(.*?)<\/li>/gsu)].map((m) =>
      (m[1] ?? '').replace(/<[^>]+>/gu, '|').replace(/\|+/gu, '|'),
    );
    expect(entries).toEqual([
      '|Error: |E_ONE|error msg|Hint:| error hint |',
      '|Requires action: |W_ONE| ×3|warn msg|Hint:| warn hint |',
    ]);
    const none = fullRun();
    none.warnings = [];
    expect(renderHtmlReport(none)).toContain('<h3>No warnings</h3>');
  });
});
