// The wizard on a project with thresholds files of 1.x (04-REQ-78) and the empty files of version 4
// (04-REQ-75). Golden files: test/golden/init/important-legacy.<lang>.w80.txt; GOLDEN_UPDATE=1
// rewrites them (12-REQ-16), the diff must be reviewed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { runCommands } from '../../../src/cli/init/commands.ts';
import { defaultAnswers, planInitChanges } from '../../../src/cli/init/index.ts';
import { LANGUAGES, translator } from '../../../src/cli/init/messages.ts';
import { importantBox } from '../../../src/cli/init/next-steps.ts';
import { copyProject, detectDir, INIT_GOLDEN, PROJECTS, removeCopies } from './init-helpers.ts';

const update = process.env['GOLDEN_UPDATE'] === '1';
const plain = { columns: 80, color: false, ascii: false };

afterAll(removeCopies);

const V3_WITH_ENTRIES = readFileSync(
  join(import.meta.dirname, '../../golden/thresholds/v3/legacy-golden-1.1.x.json'),
  'utf8',
);
const V3_EMPTY = `${JSON.stringify(
  { schemaVersion: 3, kind: 'step', generated: null, entries: {} },
  null,
  2,
)}\n`;

describe('init with thresholds files of 1.x (04-REQ-78, 04-REQ-75)', () => {
  test('04-AC-77 step 7 leaves 1.x files alone and the IMPORTANT box names only the file with entries', async () => {
    const dir = copyProject('init-esm-ts');
    writeFileSync(join(dir, 'pw-perf-thresholds.json'), V3_WITH_ENTRIES);
    writeFileSync(join(dir, 'pw-perf-thresholds.steps.json'), V3_EMPTY);
    const info = await detectDir(dir);
    expect(info.legacyThresholds).toEqual(['pw-perf-thresholds.json']);
    const plan = planInitChanges(info, defaultAnswers(info));
    const paths = plan.changes.map((c) => c.path);
    expect(paths).not.toContain('pw-perf-thresholds.json');
    expect(paths).not.toContain('pw-perf-thresholds.steps.json');
    for (const lang of LANGUAGES) {
      const text = importantBox(
        {
          t: translator(lang),
          commands: runCommands('npm run e2e:qa', 'linux'),
          files: [],
          reportDir: 'reports/pw-perf',
          fixFirst: false,
          windows: false,
          legacy: info.legacyThresholds,
        },
        plain,
      );
      expect(text, lang).toContain('pw-perf-thresholds.json');
      expect(text, lang).not.toContain('pw-perf-thresholds.steps.json');
      const file = join(INIT_GOLDEN, `important-legacy.${lang}.w80.txt`);
      if (update) {
        writeFileSync(file, text);
        continue;
      }
      expect(existsSync(file), file).toBe(true);
      expect(text, lang).toBe(readFileSync(file, 'utf8'));
    }
  });

  test('04-AC-77 a project without thresholds files gets empty version 4 files and no 1.x point', async () => {
    const info = await detectDir(join(PROJECTS, 'init-esm-ts'));
    expect(info.legacyThresholds).toEqual([]);
    const plan = planInitChanges(info, defaultAnswers(info));
    const created = plan.changes.filter((c) => c.path.startsWith('pw-perf-thresholds'));
    expect(created.map((c) => c.path).sort()).toEqual([
      'pw-perf-thresholds.json',
      'pw-perf-thresholds.steps.json',
    ]);
    for (const change of created) {
      const json = JSON.parse(change.after ?? '') as Record<string, unknown>;
      expect(json['schemaVersion']).toBe(4);
      expect(json['typicalSpread']).toBeNull();
      expect(json['entries']).toEqual({});
    }
    const text = importantBox(
      {
        t: translator('en'),
        commands: runCommands('npm run e2e:qa', 'linux'),
        files: ['pw-perf-thresholds.json', 'pw-perf-thresholds.steps.json'],
        reportDir: 'reports/pw-perf',
        fixFirst: false,
        windows: false,
      },
      plain,
    );
    expect(text).not.toContain('1.x');
  });
});
