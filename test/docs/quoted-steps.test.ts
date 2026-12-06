// Documentation of the quoted-values variant of STEPS_HIGH_CARDINALITY and of page navigation in
// NORMALIZE_HIGH_CARDINALITY (13-REQ-44, D-83): the symptom, the code sections, docs/steps.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { quotedValuesIssue } from '../../src/core/describe/index.ts';

const ROOT = join(import.meta.dirname, '../..');
const DOC = readFileSync(join(ROOT, 'docs/troubleshooting.md'), 'utf8');
const STEPS = readFileSync(join(ROOT, 'docs/steps.md'), 'utf8');
const ANCHOR = 'new-steps-show-up-in-every-run';
const SHAPES = ['Create milestone ":value"', 'Open project ":value"'];

/** Body of the "### heading" section. */
function section(heading: string): string {
  const start = DOC.indexOf(`\n### ${heading}\n`);
  const end = DOC.indexOf('\n### ', start + 1);
  return start < 0 ? '' : DOC.slice(start, end);
}

describe('13-REQ-44 quoted test data in step titles in the docs', () => {
  test('13-AC-31 the symptom and STEPS_HIGH_CARDINALITY with the messages of core/describe', () => {
    expect(DOC).toContain(`(#${ANCHOR})`);
    const body = section('STEPS_HIGH_CARDINALITY');
    expect(body).toMatch(new RegExp(`^Symptom: .*\\(#${ANCHOR}\\)`, 'mu'));
    expect(body).toContain('redactQuotedValues');
    const path = 'pw-perf-thresholds.steps.json';
    for (const w of [
      quotedValuesIssue({ run: 'test', keys: 12, shapes: SHAPES, path, env: null }),
      quotedValuesIssue({ run: 'thresholds', keys: 95, shapes: SHAPES, env: null }),
    ]) {
      expect(body).toContain(w.message);
    }
    const symptom = section('New steps show up in every run');
    expect(symptom).toContain(
      `⚠ STEPS_HIGH_CARDINALITY: ${quotedValuesIssue({ run: 'test', keys: 12, shapes: SHAPES, path, env: null }).message}`,
    );
  });

  test('13-AC-31 NORMALIZE_HIGH_CARDINALITY mentions page navigation (07-REQ-27)', () => {
    const body = section('NORMALIZE_HIGH_CARDINALITY');
    expect(body).toContain('Page navigations');
    expect(body).toContain('`document`');
  });

  test('13-AC-31 docs/steps.md names STEPS_HIGH_CARDINALITY where it describes redactQuotedValues', () => {
    const start = STEPS.indexOf('Quoted values stay in the keys by default');
    expect(start).toBeGreaterThan(0);
    const part = STEPS.slice(
      start,
      STEPS.indexOf('\n\n', STEPS.indexOf('redactQuotedValues: true', start)),
    );
    expect(part).toContain('STEPS_HIGH_CARDINALITY');
  });
});
