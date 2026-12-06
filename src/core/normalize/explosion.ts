// Key explosion detection after aggregation (07-REQ-22).
import { CARDINALITY_MIN_KEYS, MAX_KEYS_WARNING } from './constants.ts';
import type { NormalizeIssue } from './key-builder.ts';

const EXAMPLES = 3;

interface ParsedKey {
  /** "<METHOD> <label>" */
  head: string;
  segments: string[];
  /** "", "?…" or "#…" */
  query: string;
}

/** Splits a key of the 07-REQ-01 format; null for other keys (e.g. from keyBuilder). */
function parseKey(key: string): ParsedKey | null {
  const space = key.indexOf(' ');
  if (space <= 0) return null;
  const slash = key.indexOf('/', space + 1);
  if (slash < 0) return null;
  const head = key.slice(0, slash);
  if (head.slice(space + 1).includes('?')) return null;
  const rest = key.slice(slash + 1);
  // The operation part (#…, 18-REQ-06) groups like the query: '#' in a segment is escaped.
  const hash = rest.indexOf('#');
  const question = rest.indexOf('?');
  const mark = hash >= 0 && (question < 0 || hash < question) ? hash : question;
  const path = mark < 0 ? rest : rest.slice(0, mark);
  return {
    head,
    segments: path === '' ? [] : path.split('/'),
    query: mark < 0 ? '' : rest.slice(mark),
  };
}

/** A digit, a character other than a letter, "-" or "_", or more than 32 code points (07-REQ-27). */
function looksLikeValue(segment: string): boolean {
  return /[0-9]|[^\p{L}_-]/u.test(segment) || [...segment].length > 32;
}

/**
 * NORMALIZE_HIGH_CARDINALITY for every group of at least CARDINALITY_MIN_KEYS keys that differ
 * only in the path segment at one position, and NORMALIZE_TOO_MANY_KEYS for more than
 * MAX_KEYS_WARNING keys (07-REQ-22). A navigation key (07-REQ-27) counts toward a group only
 * when its differing segment looks like a value. Groups and example keys are sorted.
 */
export function detectKeyExplosion(
  endpointKeys: readonly string[],
  navigationKeys: ReadonlySet<string> = new Set(),
): NormalizeIssue[] {
  const unique = [...new Set(endpointKeys)].sort();
  const groups = new Map<string, string[]>();
  for (const key of unique) {
    const parsed = parseKey(key);
    if (parsed === null) continue;
    const navigation = navigationKeys.has(key);
    parsed.segments.forEach((segment, i) => {
      if (navigation && !looksLikeValue(segment)) return;
      const template = parsed.segments.map((s, j) => (j === i ? '*' : s)).join('/');
      const id = `${parsed.head}/${template}${parsed.query}`;
      const list = groups.get(id);
      if (list === undefined) groups.set(id, [key]);
      else list.push(key);
    });
  }

  const issues: NormalizeIssue[] = [];
  for (const template of [...groups.keys()].sort()) {
    const keys = groups.get(template) ?? [];
    if (keys.length < CARDINALITY_MIN_KEYS) continue;
    const examples = keys.slice(0, EXAMPLES).join(', ');
    issues.push({
      code: 'NORMALIZE_HIGH_CARDINALITY',
      message: `${keys.length} endpoint keys differ only in one path segment: ${template} (e.g. ${examples}).`,
      hint: 'If the segment is test data, replace it with keys.extraIdPatterns or a keys.keyBuilder function.',
    });
  }
  if (unique.length > MAX_KEYS_WARNING) {
    issues.push({
      code: 'NORMALIZE_TOO_MANY_KEYS',
      message: `The run has ${unique.length} endpoint keys, more than ${MAX_KEYS_WARNING}.`,
      hint: 'Check the keys for test data and normalize it with keys.extraIdPatterns, keys.dropQueryParams or keys.keyBuilder.',
    });
  }
  return issues;
}
