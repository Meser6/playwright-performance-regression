// Traffic that is not worth measuring (09-REQ-66, D-74): responses answered by page.route()
// (05-REQ-41) and long polling. Pure.
import type { Issue, RawRequestSample } from '../types/index.ts';

/** Keys named in the messages (09-REQ-66). */
const TOP_KEYS = 5;

/**
 * A response answered by a route (route.fulfill, routeFromHAR, route.fetch + route.fulfill;
 * 05-REQ-41): a browser request with an HTTP status and browser timing but no requestStart.
 * APIRequestContext calls (apiCall) have no requestStart either and never match.
 */
export function isRoutedSample(
  sample: Pick<RawRequestSample, 'status' | 'timeSource' | 'requestStart' | 'fromServiceWorker'> & {
    apiCall?: true;
  },
): boolean {
  return (
    typeof sample.status === 'number' &&
    sample.timeSource === 'browser' &&
    sample.requestStart === null &&
    !sample.fromServiceWorker &&
    sample.apiCall !== true
  );
}

/** What trafficIssues reads of an endpoint aggregate. */
export interface TrafficAggregate {
  count: number;
  statuses: Record<string, number>;
}

function plural(n: number, word: string, many = `${word}s`): string {
  return `${String(n)} ${n === 1 ? word : many}`;
}

/** Code unit order, never localeCompare (02-REQ-04). */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** "<key> (<text>)" of the keys with the most hits, then ", and N more" (09-REQ-66). */
function keyList(hits: readonly [string, number][], label: (key: string, n: number) => string) {
  const top = [...hits]
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))
    .slice(0, TOP_KEYS)
    .map(([key, n]) => `${key} (${label(key, n)})`)
    .join(', ');
  const more = hits.length - TOP_KEYS;
  return more > 0 ? `${top}, and ${String(more)} more` : top;
}

/**
 * COLLECTOR_RESPONSES_MOCKED and COLLECTOR_LONG_POLLING (09-REQ-66) from the endpoint aggregates
 * and the routed responses per key; at most one of each, in this order.
 */
export function trafficIssues(
  endpoints: Readonly<Record<string, TrafficAggregate>>,
  routed: Readonly<Record<string, number>>,
): Issue[] {
  const issues: Issue[] = [];
  const count = (key: string): number =>
    Object.hasOwn(endpoints, key) ? (endpoints[key]?.count ?? 0) : 0;
  const mocked = Object.entries(routed).filter(([, n]) => n > 0);
  if (mocked.length > 0) {
    const total = mocked.reduce((sum, [, n]) => sum + n, 0);
    issues.push({
      code: 'COLLECTOR_RESPONSES_MOCKED',
      message: `${plural(total, 'response')} in ${plural(mocked.length, 'endpoint')} came from page.route() mocks (route.fulfill, routeFromHAR), not from the backend: ${keyList(mocked, (key, n) => `${String(n)} of ${String(count(key))}`)}.`,
      hint: 'Exclude mocked URLs with measure.exclude: a mocked response has no backend time, and an endpoint with mocked and real responses (e.g. a HAR replay in one test) mixes both.',
    });
  }
  const polling = Object.entries(endpoints).flatMap(([key, a]): [string, number][] => {
    const pending = Object.hasOwn(a.statuses, 'PENDING') ? (a.statuses.PENDING ?? 0) : 0;
    return pending > 0 && 2 * pending >= a.count ? [[key, pending]] : [];
  });
  if (polling.length > 0) {
    const one = polling.length === 1;
    issues.push({
      code: 'COLLECTOR_LONG_POLLING',
      message: `${plural(polling.length, 'endpoint')} did not finish before the end of the test in at least half of ${one ? 'its' : 'their'} calls (long polling or streaming?): ${keyList(polling, (key, n) => `${String(n)} of ${String(count(key))} pending`)}.`,
      hint: 'Exclude long polling and streaming URLs with measure.exclude: their requests wait until the test ends, count as errors and slow every test down.',
    });
  }
  return issues;
}
