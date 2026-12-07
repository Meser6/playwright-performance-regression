// The documentation of the environment banner (13-REQ-40, D-77): the section of the code in
// troubleshooting, the symptom linking to it and the value in "Internals" of the configuration.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** The text of a `###` section up to the next heading of the same or a higher level. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) return '';
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(/^#{1,3} /mu);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('13-AC-26 documentation of the environment banner', () => {
  const troubleshooting = read('docs/troubleshooting.md');

  test('13-AC-26 the code section names the banner and 1.25; the symptom links to it', () => {
    const code = section(troubleshooting, '### EVAL_ENVIRONMENT_SLOW');
    expect(code).toContain('Everything is slower than in the thresholds run');
    expect(code).toContain('1.25');
    // Words of the method stay out of the text but for the option name (09-REQ-56).
    expect(code.replace('environmentWarnFactor', '')).not.toMatch(/\b(?:baseline|factor)\b/iu);
    const symptom = section(troubleshooting, '### Everything got slower');
    expect(symptom).toContain('(#eval_environment_slow)');
    expect(symptom).toContain('Everything is slower than in the thresholds run');
  });

  test('13-AC-26 docs/configuration.md gives 1.25 for thresholds.method.environmentWarnFactor', () => {
    const row = read('docs/configuration.md')
      .split('\n')
      .find((line) => line.startsWith('| `thresholds.method.environmentWarnFactor`'));
    expect(row).toMatch(/\| `1\.25` +\| `1\.25` +\| `1\.25` +\|/u);
  });

  test('13-AC-26 the 101 page: the banner in "When everything got slower" and in "Known limits"', () => {
    const page = read('docs/performance-testing-101.md');
    expect(section(page, '## When everything got slower')).toContain('banner');
    expect(section(page, '## Known limits').replace(/\s+/gu, ' ')).toContain(
      'the package shows a warning under the verdict, but does not fail the run because of endpoints; steps that wait for many requests can still fail it',
    );
  });
});
