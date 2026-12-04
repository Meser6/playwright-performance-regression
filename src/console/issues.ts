// Errors and warnings in the console (09-REQ-27, 09-REQ-59…61, D-64): the sections "Errors" and
// "Requires action" with Hint: and Docs:, and one line for warnings without an action. Shared by the
// run summary, the check output and the shard output. Pure.
import { docsUrl, entryHead, groupIssues, groupedWarnings } from '../core/describe/issues.ts';
import type { GroupContext, IssueEntry } from '../core/describe/issues.ts';
import { PACKAGE_NAME } from '../core/types/index.ts';
import type { Issue } from '../core/types/index.ts';
import { marks, wrapLine } from './box.ts';
import { paint } from './color.ts';

export interface SectionOptions {
  width: number;
  color: boolean;
  ascii: boolean;
  /** Version of the package in the links to the documentation (09-REQ-61). */
  toolVersion: string;
}

/** At most this many entries that require action; errors are always listed in full. */
export const MAX_WARNINGS = 10;
/** Codes named in the Information line (09-REQ-59). */
const MAX_INFO_CODES = 5;

function section(
  level: 'error' | 'warning',
  entries: readonly IssueEntry[],
  limit: number,
  opts: SectionOptions,
): string[] {
  if (entries.length === 0) return [];
  const m = marks(opts.ascii);
  const [mark, style, name] =
    level === 'error'
      ? ([m.error, 'red', 'Errors'] as const)
      : ([m.warn, 'yellow', 'Requires action'] as const);
  const lines = [paint(`${mark} ${name} (${String(entries.length)})`, style, opts.color)];
  for (const entry of entries.slice(0, limit)) {
    lines.push(
      ...wrapLine(
        {
          spans: [
            { text: `  ${mark} ${entry.code}`, style },
            { text: entryHead(entry).slice(entry.code.length) },
          ],
          indent: 4,
        },
        opts,
      ),
    );
    if (entry.hint !== undefined) {
      lines.push(...wrapLine({ text: `    Hint: ${entry.hint}`, style: 'dim', indent: 10 }, opts));
    }
    // Never wrapped or cut: a terminal only links an address in one piece (09-REQ-61).
    const url = docsUrl(entry.code, opts.toolVersion);
    if (url !== null) lines.push(paint(`    Docs: ${url}`, 'dim', opts.color));
  }
  if (entries.length > limit) {
    const more = `  … and ${String(entries.length - limit)} more (see report)`;
    lines.push(paint(more, 'dim', opts.color));
  }
  return lines;
}

/** The section of tool errors with an empty line after it; nothing without errors. */
export function errorSection(errors: readonly Issue[], opts: SectionOptions): string[] {
  const lines = section('error', groupIssues(errors), Infinity, opts);
  return lines.length === 0 ? [] : [...lines, ''];
}

/**
 * "Requires action" and the Information line with an empty line after them. `details` ends the
 * Information line: where the messages are.
 */
export function warningSections(
  context: GroupContext,
  details: string,
  opts: SectionOptions,
): string[] {
  const { action, info } = groupedWarnings(context);
  const lines = section('warning', action, MAX_WARNINGS, opts);
  if (info.length > 0) {
    const codes = info
      .slice(0, MAX_INFO_CODES)
      .map((e) => (e.count > 1 ? `${e.code} ×${String(e.count)}` : e.code));
    const more =
      info.length > MAX_INFO_CODES ? ` and ${String(info.length - MAX_INFO_CODES)} more` : '';
    lines.push(
      ...wrapLine(
        {
          text: `${marks(opts.ascii).info} Information (${String(info.length)}): ${codes.join(', ')}${more} — ${details}.`,
          style: 'dim',
          indent: 2,
        },
        opts,
      ),
    );
  }
  return lines.length === 0 ? [] : [...lines, ''];
}

/** An error on stderr before or instead of the summary, with its link (09-REQ-61). */
export function stderrIssue(issue: Pick<Issue, 'code' | 'message'>, toolVersion: string): string {
  const url = docsUrl(issue.code, toolVersion);
  return `${PACKAGE_NAME}: ${issue.code}: ${issue.message}\n${url === null ? '' : `  Docs: ${url}\n`}`;
}

export function outcomeWriteFailed(file: string, error: unknown): Issue {
  return {
    code: 'OUTCOME_WRITE_FAILED',
    message: `the outcome file could not be written to ${file}: ${error instanceof Error ? error.message : String(error)}`,
  };
}
