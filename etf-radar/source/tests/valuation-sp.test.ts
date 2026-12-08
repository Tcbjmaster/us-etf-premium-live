import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Native Node type stripping requires an explicit source extension.
import { buildSpValuation } from '../lib/valuation-sp.ts';

const today = '2026-05-14T12:00:00.000Z';
const monthly = 'Date,SP500,Earnings\n2026-03-01,2500,100';
const observed = {
  _license: 'CC BY 4.0',
  _license_exceptions: { forward: 'Do not redistribute' },
  _attribution: 'History of Market (historyofmarket.com)',
  _canonical: 'https://historyofmarket.com/api/sp500/forward-pe.json',
  _terms: 'https://historyofmarket.com/license/',
  source: {
    constituents: 'S&P 500 index members',
    perTicker: 'constituent trailing-twelve-month EPS, one snapshot per name',
    trailingSeed: 'long-run monthly S&P 500 P/E, back to 1871',
  },
  trailing: [
    { date: '2026-03-01', value: 27.89 }, { date: '2026-05-01', value: 26 },
    { date: '2026-05-09', value: 28.53 }, { date: '2026-05-08', value: 28.53 },
    { date: '2026-05-09', value: 28.54 }, { date: '2026-05-10', value: 27, basis: 'other-method' },
    { date: '2026-05-11', value: null }, { date: '2026-05-12', value: -1 },
    { date: '2026-05-16', value: 30 },
  ],
  forward: [{ date: '1995-12-31', value: 11 }],
  forwardOwn: [
    { date: '2026-05-08', value: 17.9, basis: 'dl-blended-fy1fy2' },
    { date: '2026-05-09', value: 18.3, basis: 'dl-blended-fy1fy2' },
    { date: '2026-05-12', value: 11, basis: 'licensed-terminal' },
  ],
};

test('SPX daily TTM keeps actual source dates, excludes monthly seeds, and preserves separate same-month forecast observations', () => {
  const result = buildSpValuation(monthly, observed, today);
  assert.equal(result.stale, false);
  assert.deepEqual(result.trailing.history, [{ date: '2026-03-31', value: 25 }]);
  assert.equal(result.dailyTrailing?.id, 'SPX-hom-daily-constituents-ttm-v1');
  assert.equal(result.dailyTrailing?.frequency, 'daily');
  assert.deepEqual(result.dailyTrailing?.history, [{ date: '2026-05-08', value: 28.53 }, { date: '2026-05-09', value: 28.54 }]);
  assert.equal(result.trailing.reference?.value, 28.54);
  assert.deepEqual(result.forward.history, [{ date: '2026-05-08', value: 17.9 }, { date: '2026-05-09', value: 18.3 }]);
  assert.equal(result.forward.frequency, 'daily');
  assert.equal(JSON.stringify(result).includes('1995-12-31'), false);
});

test('SPX verifies daily method and tracks permissions independently', () => {
  for (const changed of [
    { ...observed, source: { ...observed.source, trailingSeed: 'revised mixed data' } },
    { ...observed, source: { ...observed.source, trailingFrequency: 'weekly' } },
    { ...observed, _license_exceptions: { trailing: 'Restricted' } },
  ]) {
    const result = buildSpValuation(monthly, changed, today);
    assert.equal(result.dailyTrailing, undefined);
    assert.equal(result.trailing.reference, undefined);
    assert.equal(result.forward.history.length, 2);
    assert.equal(result.stale, true);
  }
  const result = buildSpValuation('', { ...observed, _license_exceptions: { forwardOwn: 'Restricted' } }, today);
  assert.equal(result.dailyTrailing?.history.length, 2);
  assert.equal(result.forward.history.length, 0);
  assert.throws(() => buildSpValuation('', { ...observed, _license_exceptions: undefined }, today));
});
