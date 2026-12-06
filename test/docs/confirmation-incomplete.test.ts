// Documentation of a confirmed regression beside an unresolved confirmation (13-REQ-43, D-81, D-82):
// the two kinds of EVAL_CONFIRMATION_INCOMPLETE, RUN_PASS_INTERRUPTED and RUN_PASS_SPAWN_FAILED, the
// table of causes quoted from core/describe and the sentences of the symptoms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { unresolvedEnding } from '../../src/core/evaluate/index.ts';
import type { UnresolvedKind } from '../../src/core/evaluate/index.ts';
import type { ConfirmationPassCause } from '../../src/core/types/index.ts';

const ROOT = join(import.meta.dirname, '../..');
const DOC = readFileSync(join(ROOT, 'docs/troubleshooting.md'), 'utf8');

/** Body of the "### heading" section, with its heading. */
function section(heading: string): string {
  const start = DOC.indexOf(`\n### ${heading}\n`);
  const end = DOC.indexOf('\n### ', start + 1);
  return start < 0 ? '' : DOC.slice(start, end);
}

/** The first bold line of a code section, joined into one line. */
function firstLine(code: string): string {
  return (/\*\*([^]*?)\*\*/u.exec(section(code))?.[1] ?? '').replace(/\s+/gu, ' ');
}

const cause = (
  kind: ConfirmationPassCause['kind'],
  extra: Partial<ConfirmationPassCause> = {},
) => ({
  kind,
  exitCode: null,
  failedDependencies: [],
  notRun: null,
  measured: null,
  ...extra,
});

/** The eight causes of 09-REQ-72 point 4 with the values of the examples. */
const CAUSES: [UnresolvedKind, { cause: ConfirmationPassCause | null; failedOnlyHere: number }][] =
  [
    ['tests-failed', { cause: null, failedOnlyHere: 2 }],
    ['not-called', { cause: null, failedOnlyHere: 0 }],
    ['no-results', { cause: cause('no-results', { exitCode: 1 }), failedOnlyHere: 0 }],
    ['interrupted', { cause: cause('interrupted'), failedOnlyHere: 0 }],
    ['spawn-failed', { cause: cause('spawn-failed'), failedOnlyHere: 0 }],
    [
      'setup-failed',
      {
        cause: cause('setup-failed', {
          failedDependencies: ['E2E-Setup'],
          notRun: 52,
          measured: 60,
        }),
        failedOnlyHere: 0,
      },
    ],
    [
      'tests-not-run',
      { cause: cause('tests-not-run', { notRun: 12, measured: 60 }), failedOnlyHere: 0 },
    ],
    ['no-samples', { cause: cause('no-samples'), failedOnlyHere: 0 }],
  ];

describe('13-REQ-43 a confirmed regression beside an unresolved confirmation in the docs', () => {
  test('13-AC-29 EVAL_CONFIRMATION_INCOMPLETE: both kinds and the table of the eight causes in order', () => {
    expect(firstLine('EVAL_CONFIRMATION_INCOMPLETE')).toBe(
      'Error — the result is not trustworthy (exit code 3) when nothing else fails the run. Warning — requires action, when the run already fails because of a confirmed slowdown or failing responses (exit code 2).',
    );
    const rows = [...section('EVAL_CONFIRMATION_INCOMPLETE').matchAll(/^\| `([^`]+)` +\|/gmu)].map(
      (m) => m[1],
    );
    const keys = [{ kind: 'api' as const }, { kind: 'api' as const }];
    expect(rows).toEqual(CAUSES.map(([kind, pass]) => unresolvedEnding(kind, pass, keys)));
    const symptom = section('Confirmation could not finish (exit code 3)');
    expect(symptom).toContain('the run\nis red anyway (exit code 2)');
    expect(section('The run is red (exit code 2)')).toContain(
      '; 1 endpoint could not be confirmed',
    );
    // A flaky test first (09-REQ-51).
    const flaky = section('Tests fail only in a confirmation pass');
    expect(flaky.indexOf('retries')).toBeLessThan(flaky.indexOf('npm script'));
  });

  test('13-AC-30 RUN_PASS_INTERRUPTED and RUN_PASS_SPAWN_FAILED have both kinds', () => {
    for (const code of ['RUN_PASS_INTERRUPTED', 'RUN_PASS_SPAWN_FAILED']) {
      expect(firstLine(code), code).toBe(
        'Error — the result is not trustworthy (exit code 3) when nothing else fails the run. Warning — requires action, when a confirmation pass stopped and the run already fails because of a confirmed slowdown (exit code 2).',
      );
    }
    expect(firstLine('TESTS_NOT_RUN')).toMatch(/^Error — .* Warning — requires action, /u);
  });

  test('13-REQ-43 the 101 page and ci.md say that a confirmed slowdown stays red', () => {
    const page = readFileSync(join(ROOT, 'docs/performance-testing-101.md'), 'utf8');
    expect(page).toContain('the endpoint that could not be confirmed does not stop the red result');
    const ci = readFileSync(join(ROOT, 'docs/ci.md'), 'utf8');
    expect(ci).toContain(
      'A confirmation that could not finish gives code 3 only when nothing else fails the run',
    );
  });
});
