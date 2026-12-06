// Shared core types (01, chapter 4.1). Every other module uses these definitions.
import { DOCS_CONFIG_URL, PACKAGE_NAME } from './constants.ts';
import type { Issue } from './generated/formats.ts';

export type { Issue };

/** Value or the list of problems that prevented it (01-REQ-04). */
export type Result<T, E = Issue> = { ok: true; value: T } | { ok: false; issues: E[] };

/** CONFIG_* issues; path is the option path, e.g. "measure.exclude". */
export type ConfigIssue = Issue & { path?: string };
/** MODE_* issues. */
export type ModeIssue = Issue;
/** CLI_* and INIT_* issues. */
export type CliIssue = Issue;
/** Issue about a file; path is the file the problem concerns. */
export type IoIssue = Issue & { path: string };

/**
 * Thrown by withPerf() for an invalid package config or mode environment; lists all issues.
 * Each issue message already starts with the option path (03-REQ-12), so the path is not
 * repeated; the hint follows on its own line. With `subject: 'thresholds'` it reports invalid
 * thresholds files found before the tests (01-REQ-45): another first line and no link to the
 * config options.
 */
export class ConfigError extends Error {
  readonly issues: ConfigIssue[];

  /**
   * `docs` gives the link to the section of a code (09-REQ-61), or null. `subject` 'run' is one
   * problem of the run itself (RUN_WORKERS_FLAG, 04-REQ-80): its message is the first line.
   */
  constructor(
    issues: ConfigIssue[],
    docs: (code: string) => string | null = () => null,
    subject: 'config' | 'thresholds' | 'run' = 'config',
  ) {
    const count = `${issues.length} ${issues.length === 1 ? 'problem' : 'problems'}`;
    const lines =
      subject === 'run'
        ? issues.flatMap((issue) => {
            const url = docs(issue.code);
            return [
              `${PACKAGE_NAME}: ${issue.message}; no test was run`,
              ...(issue.hint === undefined ? [] : [`  ${issue.hint}`]),
              ...(url === null ? [] : [`  Docs: ${url}`]),
            ];
          })
        : [
            subject === 'thresholds'
              ? `${PACKAGE_NAME}: invalid thresholds ${issues.length === 1 ? 'file' : 'files'} (${count}); no test was run`
              : `${PACKAGE_NAME}: invalid configuration (${count})`,
            ...issues.flatMap((issue) => {
              const url = docs(issue.code);
              return [
                `  - ${issue.message}`,
                ...(issue.hint === undefined ? [] : [`    ${issue.hint}`]),
                ...(url === null ? [] : [`    Docs: ${url}`]),
              ];
            }),
            ...(subject === 'thresholds' ? [] : [`See ${DOCS_CONFIG_URL} for all options.`]),
          ];
    super(lines.join('\n'));
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/** Sink for collector diagnostics, collapsed by code. */
export interface Diagnostics {
  add(issue: Issue): void;
  list(): Issue[];
}

/**
 * Type helpers for the config input type. Functions (keys.keyBuilder) and arrays are replaced
 * as a whole, never mapped over: a mapped function type would lose its call signature.
 */
type Whole = readonly unknown[] | ((...args: never[]) => unknown);
export type DeepPartial<T> = T extends readonly (infer U)[]
  ? U[]
  : T extends Whole
    ? T
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;
export type Override<T, U> = {
  [K in keyof T]: K extends keyof U
    ? U[K] extends Whole
      ? U[K]
      : U[K] extends object
        ? Override<T[K], U[K]>
        : U[K]
    : T[K];
};
