// The keys.operations note of the key details (18-REQ-13; its conditions: describe.test.ts) and
// operation keys in the key view.
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { renderHtmlReport } from '../../../src/html/index.ts';
import { RUN_REPORTS, readCase } from './fixtures.ts';

const GRAPHQL_NOTE = 'This looks like GraphQL: one key mixes all operations.';

describe('keys.operations note (18-REQ-13)', () => {
  test('the note is in the details of the key', () => {
    const report = structuredClone(readCase(join(RUN_REPORTS, 'full-run.json')).input);
    const aggregate = report.endpoints['GET /api/tickets/:id'];
    if (aggregate === undefined) throw new Error('no key');
    delete report.endpoints['GET /api/tickets/:id'];
    report.endpoints['POST /graphql'] = { ...aggregate, count: 20 };
    const markup = renderHtmlReport(report);
    expect(markup).toContain(GRAPHQL_NOTE);
    expect(renderHtmlReport(readCase(join(RUN_REPORTS, 'full-run.json')).input)).not.toContain(
      'This looks like',
    );
  });

  test('the operations golden report shows the operation keys and no note', () => {
    const markup = renderHtmlReport(readCase(join(RUN_REPORTS, 'operations.json')).input);
    expect(markup).toContain('/graphql#CreateOrder');
    expect(markup).toContain('/api/trpc#a.get+b.list');
    expect(markup).not.toContain('This looks like');
  });
});
