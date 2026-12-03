// Names of the thresholds files (02-REQ-35, D-37; 09-REQ-01). Pure: the reporter and withPerf()
// (the baseline workers, 01-REQ-44) build the same names.
import type { Kind } from '../types/index.ts';

/** File name part of each kind; endpoints have none (02-REQ-35, D-37). */
const NAME_PART: Record<Kind, string | null> = { api: null, step: 'steps' };

/** `<prefix>[.<part>][.<env>].json` (02-REQ-35). */
export function thresholdsFileName(prefix: string, kind: Kind, env: string | null): string {
  const part = NAME_PART[kind];
  return `${prefix}${part === null ? '' : `.${part}`}${env === null ? '' : `.${env}`}.json`;
}
