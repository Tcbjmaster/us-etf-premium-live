import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Native Node type stripping needs an explicit source extension.
import { monthlyObservations, monthCutoff, priorValuationWindow, valuationQuoteDay } from '../lib/valuation-analytics.ts';

const months = (values: number[]) => values.map((value, i) => ({ date: new Date(Date.UTC(2020, i + 1, 0)).toISOString().slice(0, 10), value }));

test('intraday quotes use their New York trading date across midnight UTC and date-only closes keep their day', () => {
  assert.equal(valuationQuoteDay('2026-12-01T01:00:00Z'), '2026-11-30');
  assert.equal(valuationQuoteDay('2026-07-03T04:15:00Z'), '2026-07-03');
  assert.equal(valuationQuoteDay('2026-07-02'), '2026-07-02');
  assert.equal(valuationQuoteDay('2026-02-29'), null);
});

test('monthly P/E samples keep only known positive observations and never select later daily publications at replay', () => {
  const rows = [{ date: '2020-01-31', value: 30 }, { date: '2020-01-30', value: 25 }, { date: '2020-02-31', value: 20 }, { date: '2020-02-28', value: -2 }, { date: '2020-03-31', value: 40 }];
  assert.deepEqual(monthlyObservations(rows), [rows[0], rows[4]]);
  assert.deepEqual(monthlyObservations(rows, '2020-01-30'), [rows[1]]);
  assert.equal(monthCutoff('2020-02', '2026-12-01'), '2020-02-29');
  assert.equal(monthCutoff('2027-01', '2026-12-01'), '2026-12-01');
});

test('target month is excluded, ties use middle rank, actual more expensive share counts strict comparisons', () => {
  const rows = months([1,2,3,4,5,6,6,6,7,8,9,10,6,1000]);
  const stats = priorValuationWindow(rows, rows[12], 1, 'regular');
  assert.equal(stats.count, 12);
  assert.equal(stats.median, 6);
  assert.equal(stats.percentile, 100 * 6.5 / 12);
  assert.equal(stats.higherPct, 100 * 4 / 12);
  assert.equal(stats.samePct, 25);
});

test('reported percentiles require a sufficiently regular comparison sample; short true histories retain actual dates', () => {
  const rows = months(Array.from({ length: 100 }, (_, i) => 10 + i));
  const partial = priorValuationWindow(rows, rows[99], 30, 'regular');
  assert.equal(partial.status, 'ready');
  assert.equal(partial.first, '2020-01-31');
  assert.equal(partial.count, 99);
  assert.equal(partial.percentile, 100);
  assert.equal(priorValuationWindow(rows, rows[99], 30, 'snapshots').percentile, null);
  assert.equal(priorValuationWindow(rows.filter((_, i) => i % 7 === 0), rows[99], 30, 'regular').percentile, null);
  const quarters = rows.filter((_, i) => i % 3 === 0);
  assert.equal(priorValuationWindow(quarters, quarters.at(-1), 1, 'regular', 3).count, 4);
  assert.equal(priorValuationWindow(quarters, quarters.at(-1), 1, 'regular', 3).status, 'ready');
});

test('an independent quote is compared against the months preceding its actual publication, excluding later observations', () => {
  const rows = months(Array.from({ length: 36 }, (_, i) => i + 1));
  const target = { date: '2022-01-15', value: 19 };
  const result = priorValuationWindow(rows, target, 1, 'regular');
  assert.equal(result.first, '2021-01-31');
  assert.equal(result.last, '2021-12-31');
  assert.equal(result.median, 18.5);
  assert.equal(result.percentile, 100 * 6.5 / 12);
  assert.equal(result.higherPct, 100 * 5 / 12);
});
