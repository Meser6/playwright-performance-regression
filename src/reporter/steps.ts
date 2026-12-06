// Step timings in the reporter (06-REQ-16): the step tree of each TestResult becomes step
// samples of the aggregator. Raw titles stay in memory during onTestEnd only (06-REQ-37).
import type { TestStep } from '@playwright/test/reporter';
import type { ResolvedConfig } from '../core/config/index.ts';
import { quotedValuesIssue } from '../core/describe/index.ts';
import type { LoadedThresholdsFile } from '../core/evaluate/index.ts';
import type { Aggregates, Aggregator, TestMeta } from '../core/stats/index.ts';
import {
  collectWith,
  createStepTitleSanitizer,
  detectStepKeyExplosion,
  NO_STEPS_LINE,
  quotedValues,
  secretRedactedIssue,
  stepNormalizationFingerprint,
  stepTestPrefix,
  varyingKeysOfTestRun,
  varyingKeysOfThresholdsRun,
} from '../core/steps/index.ts';
import type { Redaction, SanitizedTitle, StepNode } from '../core/steps/index.ts';
import type { Issue } from '../core/types/index.ts';
import type { SuiteLike, TestLike } from './types.ts';

/** The fields of a Playwright TestStep the reporter reads (06-REQ-16). */
export type StepLike = Pick<TestStep, 'category' | 'title' | 'startTime' | 'duration'> & {
  error?: unknown;
  annotations?: readonly { type: string }[];
  location?: { file: string; line: number } | undefined;
  steps: readonly StepLike[];
};

function toNodes(steps: readonly StepLike[], relative: (file: string) => string): StepNode[] {
  return steps.map((step) => ({
    category: step.category,
    title: step.title,
    startTime: step.startTime.getTime(),
    duration: step.duration,
    hasError: step.error !== undefined && step.error !== null,
    skipped: (step.annotations ?? []).some((a) => a.type === 'skip'),
    location:
      step.location === undefined
        ? null
        : { file: relative(step.location.file), line: step.location.line },
    steps: toNodes(step.steps, relative),
  }));
}

/** Titles of the describe blocks and the test, without project and file (06-REQ-39). */
function testTitles(test: TestLike): string[] {
  const titles = [test.title];
  for (let s: SuiteLike | undefined = test.parent; s?.type === 'describe'; s = s.parent) {
    titles.unshift(s.title);
  }
  return titles;
}

export class StepRecorder {
  private readonly cfg: ResolvedConfig;
  private readonly sanitize: (title: string) => SanitizedTitle;
  private readonly redactions: Redaction[] = [];

  constructor(cfg: ResolvedConfig) {
    this.cfg = cfg;
    this.sanitize = createStepTitleSanitizer({
      normalizeTitles: cfg.measure.steps.normalizeTitles,
      redactQuotedValues: cfg.measure.steps.redactQuotedValues,
      idPatterns: cfg.keys.idPatterns,
      extraIdPatterns: cfg.keys.extraIdPatterns,
    });
  }

  get enabled(): boolean {
    return this.cfg.measure.steps.enabled;
  }

  /** Step fingerprint of the run, or null while steps are off (06-REQ-25). */
  fingerprint(): string | null {
    return this.enabled
      ? stepNormalizationFingerprint(this.cfg.measure.steps, this.cfg.keys)
      : null;
  }

  /**
   * Adds the step samples of one result, before endResult (08-REQ-40). Results of projects that
   * are not measured are counted as outside samples by the aggregator (06-REQ-19).
   */
  record(
    aggregator: Aggregator,
    test: TestLike,
    steps: readonly StepLike[] | undefined,
    meta: TestMeta,
    relative: (file: string) => string,
  ): void {
    if (!this.enabled || steps === undefined || steps.length === 0) return;
    const testPrefix =
      this.cfg.measure.steps.groupBy === 'test'
        ? stepTestPrefix(meta.file, testTitles(test), this.sanitize)
        : '';
    const { samples, redactions } = collectWith(
      toNodes(steps, relative),
      {
        ...this.cfg.measure.steps,
        idPatterns: this.cfg.keys.idPatterns,
        extraIdPatterns: this.cfg.keys.extraIdPatterns,
        testPrefix,
      },
      this.sanitize,
    );
    this.redactions.push(...redactions);
    samples.forEach((sample, ordinal) => {
      aggregator.addStep({ ...sample, test: meta, ordinal });
    });
  }

  /**
   * The informational line of a run without step samples (06-REQ-29), or null; since D-85 only in
   * a thresholds run that measured endpoints.
   */
  noStepsLine(
    stepKeys: readonly string[],
    mode: 'test' | 'thresholds',
    endpointKeys: number,
  ): string | null {
    if (mode !== 'thresholds' || endpointKeys === 0) return null;
    return this.enabled && stepKeys.length === 0 ? `${NO_STEPS_LINE}\n` : null;
  }

  /** STEPS_* warnings of the run (06, chapter 8), after aggregation. */
  issues(stepKeys: readonly string[]): Issue[] {
    if (!this.enabled) return [];
    const issues: Issue[] = [...detectStepKeyExplosion(stepKeys)];
    const secret = secretRedactedIssue(this.redactions);
    if (secret !== null) issues.push(secret);
    return issues;
  }

  /**
   * STEPS_HIGH_CARDINALITY in its quoted-values variant (06-REQ-40), after the warnings of
   * 06-REQ-26, with the keys it counts (for the THRESHOLDS_KEYS_ON_DEFAULTS note, 09-REQ-36);
   * null when the variant does not apply (point 5) or with fewer than 3 varying keys.
   */
  quotedValues(
    aggregates: Pick<Aggregates, 'steps' | 'passes'>,
    run:
      { mode: 'test'; file: LoadedThresholdsFile } | { mode: 'thresholds'; measuredPasses: number },
  ): { issue: Issue; keys: string[] } | null {
    const steps = this.cfg.measure.steps;
    if (!steps.enabled || steps.redactQuotedValues || !steps.normalizeTitles) return null;
    const runKeys = Object.keys(aggregates.steps);
    const env = this.cfg.run.env;
    if (run.mode === 'test') {
      if (run.file.status !== 'loaded') return null;
      const entryKeys = Object.keys(run.file.file.entries);
      if (entryKeys.length === 0) return null;
      const found = quotedValues(varyingKeysOfTestRun(runKeys, entryKeys), runKeys);
      if (found === null) return null;
      const issue = quotedValuesIssue({
        run: 'test',
        keys: found.keys.length,
        shapes: found.shapes,
        path: run.file.path,
        env,
      });
      return { issue, keys: found.keys };
    }
    if (run.measuredPasses < 3) return null;
    const single = runKeys.filter((key) => aggregates.passes.step[key]?.perPass.length === 1);
    const found = quotedValues(varyingKeysOfThresholdsRun(single), runKeys);
    if (found === null) return null;
    const issue = quotedValuesIssue({
      run: 'thresholds',
      keys: found.keys.length,
      shapes: found.shapes,
      env,
    });
    return { issue, keys: found.keys };
  }
}
