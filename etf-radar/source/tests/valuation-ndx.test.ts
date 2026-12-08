import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Native Node type stripping needs an explicit source extension.
import { getNdxValuation } from '../lib/valuation-ndx.ts';

const fundData = {
  meta: { is_mock: false },
  data: {
    index: 'nasdaq-100', metric: 'pe_ttm', methodology: 'danjuan-pe-ttm-v1',
    frequency: 'weekly_sampled', status: 'available',
    points: [
      { source_date: '2020-01-13', pe_ttm: 30 },
      { source_date: '2020-01-06', pe_ttm: 21 },
      { source_date: '2020-01-09', pe_ttm: 25 },
      { source_date: '2020-02-03', pe_ttm: 32 },
      { source_date: '2999-12-31', pe_ttm: 41 },
    ],
  },
};

const consensus = {
  _license: 'CC BY 4.0', _attribution: 'History of Market (historyofmarket.com)',
  _canonical: 'https://historyofmarket.com/api/ndx/forward-pe.json',
  _terms: 'https://historyofmarket.com/license/',
  _license_exceptions: { forward: 'Display only. Do not redistribute.' },
  source: {
    constituents: 'Nasdaq 100 index members',
    perTicker: 'constituent trailing-twelve-month EPS, one snapshot per name',
    trailingSeed: null,
  },
  trailing: [
    { date: '2026-05-11', value: 36.60 },
    { date: '2026-05-12', value: 36.77 },
    { date: '2026-05-13', value: 10, basis: 'changed-method' },
    { date: '2020-01-01', value: 2 },
  ],
  forward: [{ date: '2001-01-01', value: 200 }],
  forwardOwn: [
    { date: '2020-01-01', value: 22, basis: 'dl-blended-fy1fy2' },
    { date: '2020-02-01', value: 21, basis: 'other-method' },
  ],
};

test('NDX archive contains independent completed monthly means, a dated spot citation, and only reusable daily forecast data', async context => {
  context.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json(url.includes('qdiilens.com') ? fundData : consensus));
  const result = await getNdxValuation();
  assert.equal(result.stale, false);
  assert.deepEqual(result.trailing.history, [{ date: '2020-01-31', value: 27.5 }]);
  assert.equal(result.trailing.reference?.date, '2020-02-03');
  assert.equal(result.trailing.reference?.value, 32);
  assert.equal(result.dailyTrailing?.id, 'NDX-hom-daily-constituents-ttm-v1');
  assert.equal(result.dailyTrailing?.frequency, 'daily');
  assert.deepEqual(result.dailyTrailing?.history, [{ date: '2026-05-11', value: 36.60 }, { date: '2026-05-12', value: 36.77 }]);
  assert.equal(result.forward.frequency, 'daily');
  assert.deepEqual(result.forward.history, [{ date: '2020-01-01', value: 22 }]);
  assert.equal(JSON.stringify(result).includes('2001-01-01'), false);
});

test('NDX sources fail independently and reject mock data and revoked reuse permissions', async context => {
  let allowTtm = true;
  let allowDailyTtm = true;
  context.mock.method(globalThis, 'fetch', async (url: string) => Response.json(
    url.includes('qdiilens.com')
      ? { ...fundData, meta: { is_mock: !allowTtm } }
      : { ...consensus, _license_exceptions: { ...consensus._license_exceptions, forwardOwn: 'No reuse', ...(allowDailyTtm ? {} : { trailing: 'No reuse' }) } },
  ));
  const partial = await getNdxValuation();
  assert.equal(partial.stale, true);
  assert.equal(partial.trailing.history.length, 1);
  assert.equal(partial.forward.history.length, 0);
  allowTtm = false;
  const dailyOnly = await getNdxValuation();
  assert.equal(dailyOnly.dailyTrailing?.history.length, 2);
  assert.equal(dailyOnly.trailing.history.length, 0);
  allowDailyTtm = false;
  await assert.rejects(getNdxValuation);
});
