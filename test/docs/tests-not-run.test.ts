// Documentation of a failed setup project (13-REQ-42, D-80, D-82): the symptom, the sections of the
// codes and the examples, quoted from the golden console file and core/describe.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { testsNotRunIssue } from '../../src/core/describe/index.ts';

const ROOT = join(import.meta.dirname, '../..');
const DOC = readFileSync(join(ROOT, 'docs/troubleshooting.md'), 'utf8');
const ANCHOR = 'nothing-was-measured-because-a-setup-test-failed-exit-code-3';

/** Body of the "### heading" section. */
function section(heading: string): string {
  const start = DOC.indexOf(`\n### ${heading}\n`);
  const end = DOC.indexOf('\n### ', start + 1);
  return start < 0 ? '' : DOC.slice(start, end);
}

describe('13-REQ-42 a failed setup project in the docs', () => {
  test('13-AC-28 the symptom, the code sections and the cause of EVAL_CONFIRMATION_INCOMPLETE', () => {
    expect(DOC).toContain(`(#${ANCHOR})`);
    for (const code of ['TESTS_NOT_RUN', 'RUN_PASS_NOT_MEASURED']) {
      expect(section(code)).toMatch(new RegExp(`^Symptom: .*\\(#${ANCHOR}\\)`, 'mu'));
    }
    expect(section('EVAL_CONFIRMATION_INCOMPLETE')).toContain(
      'did not run the tests that depend on the setup project',
    );
    // "What you see" is a fragment of the golden console file.
    const golden = readFileSync(join(ROOT, 'test/golden/console/tests-not-run.w120.txt'), 'utf8');
    const example = /```text\n([^]*?)\n```/u.exec(
      section('Nothing was measured because a setup test failed (exit code 3)'),
    )?.[1];
    expect(example).toBeDefined();
    expect(golden).toContain(example);
  });

  test('13-AC-30 TESTS_NOT_RUN has both kinds, the partial example and the unseen entries', () => {
    const body = section('TESTS_NOT_RUN');
    expect(body).toMatch(
      /^\n### TESTS_NOT_RUN\n\n\*\*Error — the result is not trustworthy \(exit code 3\) when nothing was measured\. Warning — requires\naction, when only some measured tests did not run/u,
    );
    const partial = testsNotRunIssue(
      { notRun: 12, measured: 60, failedDependencies: ['CRC-Setup'] },
      false,
    ).issue.message;
    expect(body).toContain(partial);
    expect(section('THRESHOLDS_UNSEEN_ENTRIES')).toContain('TESTS_NOT_RUN');
  });
});
