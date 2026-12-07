// Documentation of the fixes after the QA check run 16i (13-REQ-45, D-87): run.apiOnly in Quick
// start and Basics, both variants of RUN_NO_BROWSER_TESTS, steps under the environment banner and
// the false alarms of an E2E suite on 1 worker in "Known limits".
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const flat = (text: string): string => text.replace(/\s+/gu, ' ');

/** The text of a section up to the next heading of the same or a higher level. */
function section(text: string, heading: string): string {
  const level = /^#+/u.exec(heading)?.[0].length ?? 2;
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) return '';
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(new RegExp(`^#{1,${String(level)}} `, 'mu'));
  return next === -1 ? rest : rest.slice(0, next);
}

/** The headings of a Markdown page as GitHub anchors (without the leading #). */
function anchors(text: string): string[] {
  return [...text.matchAll(/^#{1,6} (.+)$/gmu)].map((m) =>
    (m[1] ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9 _-]/gu, '')
      .replace(/ /gu, '-'),
  );
}

const ACTION_MESSAGE =
  'No measured test opened a browser, yet this run used 1 worker: perf runs measure browser tests on 1 worker unless run.apiOnly is true.';
const ACTION_HINT =
  'If these tests never open a browser, set run.apiOnly: true in the perf config: they then run on up to 8 workers (workers in the Playwright config, at most the CPU cores of this machine), so perf runs take less time. Then derive the thresholds again.';
const INFO_MESSAGE =
  'No measured test opened a browser, yet perf runs use 1 worker for browser tests.';
const INFO_HINT =
  'If these tests never open a browser, set run.apiOnly: true in the perf config: API-only tests are measured on the workers in the Playwright config, at most the CPU cores of this machine; with more than 1 worker there, perf runs take less time. Then derive the thresholds again.';

describe('13-AC-32 documentation of the fixes after 16i', () => {
  const configuration = read('docs/configuration.md');
  const troubleshooting = read('docs/troubleshooting.md');
  const page101 = read('docs/performance-testing-101.md');

  test('13-AC-32 Quick start and What to measure say set run.apiOnly: true with a link to #runapionly', () => {
    expect(anchors(configuration)).toContain('runapionly');
    const quickStart = flat(section(read('README.md'), '## Quick start'));
    expect(quickStart).toContain('set run.apiOnly: true');
    expect(quickStart).toContain('(docs/configuration.md#runapionly)');
    const basics = section(configuration, '## Basics');
    const measure = flat(section(basics, '### What to measure'));
    expect(measure).toContain('set run.apiOnly: true');
    expect(measure).toContain('[Reference](#runapionly)');
    // Basics still has 11 options (13-AC-20), run.apiOnly is not one of them.
    const options = [...basics.matchAll(/^\*\*`([^`]+)`\*\*/gmu)].map((m) => m[1]);
    expect(options).toHaveLength(11);
    expect(options).not.toContain('run.apiOnly');
  });

  test('13-AC-32 RUN_NO_BROWSER_TESTS: both groups in the first line, both messages as the package writes them', () => {
    const code = section(troubleshooting, '### RUN_NO_BROWSER_TESTS');
    const first = flat(code.trimStart().split('\n\n')[0] ?? '');
    expect(first).toMatch(
      /^\*\*Warning — requires action, when run\.apiOnly: true would run the tests on more than 1 worker\. Warning — information, nothing to do, when it would still be 1 worker\.\*\*/u,
    );
    for (const text of [ACTION_MESSAGE, ACTION_HINT, INFO_MESSAGE, INFO_HINT]) {
      expect(code).toContain(text);
    }
    // The symptom of long runs names run.apiOnly first.
    const symptom = section(
      troubleshooting,
      '### The perf run takes much longer than a normal test run',
    );
    const check = flat(symptom.slice(symptom.indexOf('**What to check**')));
    expect(check).toMatch(/^\*\*What to check\*\* 1\. If the measured tests never open a browser/u);
    expect(check).toContain('run: { apiOnly: true }');
  });

  test('13-AC-32 EVAL_ENVIRONMENT_SLOW and the 101 page say that steps can still be reported', () => {
    const code = flat(section(troubleshooting, '### EVAL_ENVIRONMENT_SLOW'));
    for (const text of [code, flat(page101)]) {
      expect(text).not.toContain('is not reported per endpoint or step');
      expect(text).toContain('steps that wait for many requests');
    }
  });

  test('13-AC-32 Known limits: false alarms of E2E on 1 worker, a link to the steps with more than one usual time, no 5 % promise', () => {
    const limits = flat(section(page101, '## Known limits'));
    expect(limits).toContain('(steps.md#steps-with-more-than-one-usual-time)');
    expect(limits).toContain('on 1 worker');
    expect(limits).toContain('longer than 3 passes');
    expect(limits).not.toMatch(/5 ?%/u);
  });
});
