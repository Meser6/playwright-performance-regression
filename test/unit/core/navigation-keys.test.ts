// Page navigation in the key explosion detection (07-REQ-27, D-83).
import { describe, expect, test } from 'vitest';
import { resolveConfig } from '../../../src/core/config/index.ts';
import { createKeyBuilder, detectKeyExplosion } from '../../../src/core/normalize/index.ts';
import { Aggregator, resultId, testIdentity } from '../../../src/core/stats/index.ts';
import type { EnrichedRequestSample, TestMeta } from '../../../src/core/stats/index.ts';
import { JournalAggregator, replayEntries } from '../../../src/reporter/pass-file.ts';

const resolved = resolveConfig({}, {});
if (!resolved.ok) throw new Error('config');
const CFG = resolved.value.config;
const OPTIONS = {
  advanced: CFG.advanced,
  successStatuses: CFG.measure.successStatuses,
  errors: { statuses: CFG.checks.errors.statuses },
  measuredProjects: new Set(['chromium']),
  evaluatedPercentile: CFG.checks.time.percentile.level,
  rawUrls: CFG.report.rawUrls,
};

const TEST: TestMeta = {
  identity: testIdentity('chromium', 'a.spec.ts', 'a'),
  resultId: resultId('a', 0, 0),
  title: 'a',
  project: 'chromium',
  file: 'a.spec.ts',
  line: 1,
  repeatEachIndex: 0,
  retry: 0,
  failed: false,
  startTime: 0,
};

function sample(resourceType: string): EnrichedRequestSample {
  return {
    method: 'GET',
    url: 'https://app.example/x',
    resourceType,
    status: 200,
    startTime: 0,
    duration: 100,
    requestStart: 1,
    ttfb: 50,
    timeSource: 'browser',
    fromServiceWorker: false,
    ordinal: 0,
    test: TEST,
  };
}

const ROUTES = [
  'assets',
  'buildings',
  'work-orders',
  'reports',
  'users',
  'settings',
  'inspections',
  'contracts',
  'vendors',
  'locations',
  'meters',
  'documents',
  'audit_log',
  'dashboard',
  'calendar',
  'tasks',
  'teams',
  'invoices',
  'projects',
  'help',
];
const dates = (n: number, prefix = '/reports'): string[] =>
  Array.from({ length: n }, (_, i) => `GET ${prefix}/2026-11-${String(i + 1).padStart(2, '0')}`);
const all = (keys: readonly string[]): Set<string> => new Set(keys);
const messages = (keys: readonly string[], nav: ReadonlySet<string>) =>
  detectKeyExplosion(keys, nav).map((i) => i.message);

describe('07-REQ-27 page navigation in NORMALIZE_HIGH_CARDINALITY', () => {
  test('07-AC-16 route names are not counted; value-like segments and API keys are', () => {
    const routes = ROUTES.map((r) => `GET /${r}`);
    expect(messages(routes, all(routes))).toEqual([]);
    const api = detectKeyExplosion(routes, new Set());
    expect(api.map((i) => i.code)).toEqual(['NORMALIZE_HIGH_CARDINALITY']);
    expect(api[0]?.message).toMatch(/^20 endpoint keys .*: GET \/\* /u);

    const reports = dates(20);
    expect(messages(reports, all(reports))).toEqual([
      expect.stringMatching(/^20 endpoint keys .*: GET \/reports\/\* /u),
    ]);
    const users = Array.from({ length: 12 }, (_, i) => `GET /users/user${'abcdefghijkl'[i]}.nowak`);
    expect(messages(users, all(users))).toEqual([expect.stringContaining('GET /users/*')]);

    const named = ROUTES.slice(0, 15).map((r) => `GET /${r}`);
    const apiKeys = ['GET /a1', 'GET /a2', 'GET /a3', 'GET /a4', 'GET /a5', 'GET /a6'];
    expect(messages([...named, ...apiKeys], all(named))).toEqual([]);
    const datedNav = dates(8, '');
    const mixed = messages([...datedNav, 'GET /b1', 'GET /b2', 'GET /b3'], all(datedNav));
    expect(mixed).toEqual([expect.stringMatching(/^11 endpoint keys .*: GET \/\* /u)]);
  });

  test('07-AC-16 letters outside ASCII are letters; a code longer than 32 is a value', () => {
    const build = createKeyBuilder(CFG.keys, { baseOrigins: ['https://app.example'] });
    const words = ['zamówienia', 'użytkownicy', 'płatności', 'źródła', 'ćwiczenia', 'łąki'];
    const keys = [...words, ...ROUTES.slice(0, 6)].map((w) => {
      const r = build({
        method: 'GET',
        url: `https://app.example/projekty/${encodeURIComponent(w)}`,
        resourceType: 'document',
      });
      if (!r.ok) throw new Error('key');
      return r.key;
    });
    expect(keys).toContain('GET /projekty/zamówienia');
    expect(messages(keys, all(keys))).toEqual([]);
    const long = Array.from(
      { length: 10 },
      (_, i) => `GET /p/${'abcdefghij'[i]?.repeat(33) ?? ''}`,
    );
    expect(messages(long, all(long))).toEqual([expect.stringContaining('GET /p/*')]);
  });

  test('07-AC-16 the aggregator keeps keys with document samples only, also across shards', () => {
    const agg = new Aggregator(OPTIONS);
    agg.addRequest('GET /assets', sample('document'), null, null, null);
    agg.addRequest('GET /assets', sample('document'), null, null, null);
    agg.addRequest('GET /tickets', sample('document'), null, null, null);
    agg.addRequest('GET /tickets', sample('xhr'), null, null, null);
    agg.addRequest('GET /tickets', sample('document'), null, null, null);
    agg.addRequest('GET /api/x', sample('fetch'), null, null, null);
    expect([...agg.navigationKeys()]).toEqual(['GET /assets']);

    // A merge replays the samples of each shard file (17-REQ-10).
    const shard = (type: string) => {
      const s = new JournalAggregator(OPTIONS);
      s.journal = [];
      s.newSegment(1, 'pass');
      s.addRequest('GET /buildings', sample(type), null, null, null);
      s.addRequest('GET /assets', sample('document'), null, null, null);
      return s.journal;
    };
    const merged = new Aggregator(OPTIONS);
    replayEntries(merged, shard('document'));
    replayEntries(merged, shard('xhr'));
    expect([...merged.navigationKeys()]).toEqual(['GET /assets']);
  });
});
