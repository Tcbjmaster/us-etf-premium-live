import assert from 'node:assert/strict';
import test from 'node:test';
import { collectorState, statusTime, validUpdateStatus, type UpdateStatus } from '../lib/update-status.ts';

const status: UpdateStatus = {
  schemaVersion: 1, mode: 'scheduled-snapshot', expectedQuoteIntervalMinutes: 15,
  lastAttemptAt: '2026-12-19T00:00:00Z', lastFinishedAt: '2026-12-19T00:01:00Z', lastSuccessAt: '2026-12-19T00:01:00Z',
  lastDailyAttemptAt: null, lastDailySuccessAt: null, runUrl: null,
  datasets: { market: { label: 'ETF 行情', outcome: 'ok', lastAttemptAt: '2026-12-19T00:00:00Z', lastSuccessAt: '2026-12-19T00:01:00Z', latestObservationAt: '2026-12-18', sourceDates: { '513100:quote': '20261218150000' }, errors: [] } },
};

test('collector completion cannot silently turn old source observations into current prices', () => {
  assert.equal(validUpdateStatus(status), true);
  assert.equal(collectorState(status, Date.parse('2026-12-19T00:02:00Z')), 'collected');
  assert.equal(status.datasets.market.latestObservationAt, '2026-12-18');
  assert.equal(statusTime(status.datasets.market.sourceDates['513100:quote']), '2026-12-18 15:00:00');
  assert.equal(collectorState(status, Date.parse('2026-12-19T02:00:00Z')), 'delayed');
  assert.equal(collectorState(status, Date.parse('2026-12-18T23:00:00Z')), 'unknown');
});

test('all source failures are distinct from partial collection and invalid status', () => {
  const failed = { ...status, datasets: { market: { ...status.datasets.market, outcome: 'failed' as const } } };
  assert.equal(collectorState(failed, Date.parse('2026-12-19T00:02:00Z')), 'failed');
  assert.equal(collectorState({ ...failed, datasets: { ...failed.datasets, other: status.datasets.market } }, Date.parse('2026-12-19T00:02:00Z')), 'partial');
  assert.equal(validUpdateStatus({ ...status, lastFinishedAt: 'invalid' }), false);
  assert.equal(validUpdateStatus({ ...status, expectedQuoteIntervalMinutes: 0 }), false);
});
