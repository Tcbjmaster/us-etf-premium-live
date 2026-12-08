import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error Native Node type stripping needs the source extension.
import { evaluateValuationAllocation } from '../lib/valuation-allocation.ts';
import type { IndexValuation, PeObservation, PeTrack } from '../lib/valuation-types';

const day = '2026-12-02';
function sampleTrack(values: number[], target: PeObservation): PeTrack {
  const end = new Date(target.date + 'T00:00:00Z');
  const prior = values.map((value, index) => ({
    date: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - values.length + index + 1, 0)).toISOString().slice(0, 10), value,
  }));
  return { id: 'test', basis: 'test', history: [...prior, target], comparison: 'regular', sources: [], notes: [] };
}

function index(trailing: PeTrack, forward: PeTrack = sampleTrack([], { date: '2026-12-01', value: 18 })): IndexValuation {
  return { symbol: 'NDX', fetchedAt: day + 'T00:00:00Z', trailing, forward, warnings: [] };
}
function sampleBefore(value: number): PeTrack {
  return sampleTrack(Array.from({length: 120}, (_, i) => i + 10), { date: '2026-11-30', value });
}
const band = (data: IndexValuation, date = day) => {
  const r = evaluateValuationAllocation(data, date);
  return [r.minTenths, r.maxTenths];
};

test('archived example uses like-for-like long and three-year windows, old TTM is capped and Nasdaq is supported by 119 months', () => {
  // Select the deployed example vintage explicitly so ongoing source refreshes cannot alter a regression expectation.
  const make = (symbol: 'SPX' | 'NDX') => {
    const long = symbol === 'SPX' ? 360 : 119;
    const cheapLong = symbol === 'SPX' ? 229 : 22;
    const cheapShort = symbol === 'SPX' ? 6 : 0;
    const target = symbol === 'SPX' ? { date: '2026-09-30', value: 25.95 } : { date: '2026-11-30', value: 26.21 };
    const history = [...Array(cheapLong - cheapShort).fill(20), ...Array(long - 36 - cheapLong + cheapShort).fill(40), ...Array(cheapShort).fill(22), ...Array(36 - cheapShort).fill(41)];
    const trailing = sampleTrack(history, target);
    trailing.reference = { date: day, value: 24.44, basis: 'independent', source: {name:'quote',url:'https://example.org'} };
    return { ...index(trailing), symbol };
  };
  const sp = make('SPX'), ndx = make('NDX');
  assert.deepEqual(band(sp), [1, 1]);
  assert.equal(evaluateValuationAllocation(sp, day).longWindow.count, 360);
  assert.deepEqual(band(ndx), [2, 3]);
  assert.equal(evaluateValuationAllocation(ndx, day).longWindow.count, 119);
  for (const name of ['sp','ndx']) {
    const resolved = new URL('../public/data/valuation-' + name + '.json', import.meta.url);
    const record = JSON.parse(readFileSync(resolved, 'utf8')) as IndexValuation;
    const decision = evaluateValuationAllocation(record, record.fetchedAt);
    assert(decision.asOf.length === 10);
    assert(decision.forward && decision.trailing);
  }
});

test('unverified or stale valuations withhold a numeric range and a high fresh valuation may explicitly say zero', () => {
  assert.deepEqual(band(index(sampleBefore(20)), 'invalid'), [null, null]);
  assert.deepEqual(band(index(sampleBefore(20)), '2027-06-30'), [null, null]);
  assert.deepEqual(band(index(sampleBefore(20)), '2027-01-19'), [null, null]);
  assert.deepEqual(band(index(sampleBefore(150))), [0, 0]);
  assert.deepEqual(band(index(sampleTrack(Array(11).fill(40), { date: day, value: 20 }))), [null, null]);
});

test('regression of sources, future observations and independent-method references do not insert a better historical rank', () => {
  const trailing = sampleBefore(18);
  trailing.reference = { date: '2026-12-03', value: 4, basis: 'other', source: { name: 'another', url: 'https://example.org' } };
  trailing.history.push({ date: '2026-12-03', value: 120 });
  const forward = sampleTrack([], { date: '2026-08-05', value: 22 });
  const staleForward = evaluateValuationAllocation(index(trailing, forward), '2026-12-03T01:00:00Z');
  assert.deepEqual([staleForward.minTenths, staleForward.maxTenths], [1, 1]);
  assert.equal(staleForward.trailingReference, null);
  assert.equal(staleForward.trailing?.date, '2026-11-30');
  assert.equal(staleForward.asOf, '2026-12-02');
});

test('forward confirmation only applies to sufficient fresh same-method samples and never increases a band', () => {
  const cheap = sampleBefore(18);
  const expensiveForward = sampleTrack(Array(36).fill(16), { date: day, value: 21 });
  assert.deepEqual(band(index(cheap, expensiveForward)), [0, 0]);
  const elevated = sampleTrack([...Array(30).fill(15), ...Array(6).fill(20)], { date: day, value: 19 });
  assert.deepEqual(band(index(cheap, elevated)), [0, 1]);
  const little = sampleTrack(Array(8).fill(15), { date: day, value: 21 });
  assert.deepEqual(band(index(cheap, little)), [2, 3]);
  assert.deepEqual(band(index(sampleBefore(150), sampleTrack(Array(36).fill(40), { date: day, value: 10 }))), [0, 0]);
});

test('rank boundaries are inclusive on the upper-risk side, and equal-value samples receive a middle rank', () => {
  const rank = (numberLess: number) => {
    const values = [...Array(numberLess).fill(10), ...Array(120 - numberLess).fill(30)];
    return index(sampleTrack(values, { date: day, value: 20 }));
  };
  assert.deepEqual(band(rank(29)), [2, 3]);
  assert.deepEqual(band(rank(30)), [1, 2]);
  assert.deepEqual(band(rank(90)), [0, 1]);
  assert.deepEqual(band(rank(108)), [0, 0]);
  assert.deepEqual(band(index(sampleTrack(Array(120).fill(25), { date: day, value: 25 }))), [0, 1]);
});

test('new daily TTM confirms freshness without switching the monthly comparison series', () => {
  const vintage = sampleBefore(18);
  const previousSource = { date: '2026-11-27', value: 25.61, basis: 'weekly', source: {name: 'weekly', url: 'https://example.org'} };
  const data = index({ ...vintage, reference: previousSource });
  const initial = evaluateValuationAllocation(data, day);
  const dailyTrailing: PeTrack = { ...vintage, history: [
    { date: day, value: 23.38 }, { date: '2026-12-03', value: 22.17 },
  ] };
  const updated = evaluateValuationAllocation({ ...data, dailyTrailing }, day);
  assert.deepEqual(updated.trailingReference, { date: day, value: 23.38 });
  assert.deepEqual(updated.trailing, initial.trailing);
  assert.deepEqual(updated.longWindow, initial.longWindow);
});
