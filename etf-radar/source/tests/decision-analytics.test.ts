import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Explicit extension is required by Node's native TypeScript runner.
import { buildDecisionModel, getSwitchDecision, pairBinFor, signalFor, summarizeDistribution, verifySwitch } from '../lib/decision-analytics.ts';
import type { Fund, Observation } from '../lib/analytics.ts';

const funds: Fund[] = [
  { code: '513100', name: 'A', market: 'nasdaq', color: '#111' },
  { code: '513300', name: 'B', market: 'nasdaq', color: '#222' },
  { code: '159941', name: 'C', market: 'nasdaq', color: '#333' },
];
function calendar(count: number): string[] {
  const dates: string[] = [], day = new Date('2023-01-02T00:00:00Z');
  while (dates.length < count) {
    if (day.getUTCDay() > 0 && day.getUTCDay() < 6) dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}
function fixture(count: number, premium: (index: number, fund: number) => number): Observation[] {
  const dates = calendar(count + 1), rows: Observation[] = [];
  for (let i = 0; i < count; i++) for (let f = 0; f < funds.length; f++) {
    rows.push({ date: dates[i + 1], navDate: dates[i], code: funds[f].code, nav: 1, price: 1 + premium(i, f) / 100 });
  }
  return rows;
}
const close = (actual: number | null, expected: number, tolerance = 1e-8) => { assert.notEqual(actual, null); assert.ok(Math.abs(actual! - expected) < tolerance, `${actual} != ${expected}`); };

test('uses lagged valuation dates and a rolling median, excludes duplicates and invalid NAV alignments', () => {
  const rows = fixture(110, (i, f) => f === 0 ? i === 99 ? 200 : 2 : 0);
  const base = rows[0];
  rows.push({ ...base, price: 200 }, { ...base, date: '2025-01-03', navDate: '2025-01-03' }, { ...base, date: '2025-01-04', navDate: '2025-01-05' });
  const model = buildDecisionModel(rows, [], { funds });
  assert.equal(model.points.length, 330);
  const a = model.byCode['513100'];
  assert.equal(a[98].structural, null);
  close(a[99].structural, 2); // A mean would be 3.98: an outlier must not change the baseline.
  close(a[99].elastic, 198);
  close(a[100].delta1, -198);
  close(a[104].delta5, -198);
  close(a[100].priceChange, (1.02 / 3 - 1) * 100);
  assert.equal(model.latestDate, a[109].date);
  assert.ok(model.warnings.some(w => w.includes('3 条')));
});

test('latest quote cohort never mixes dates or replaces newer history with stale quotes', () => {
  const rows = fixture(105, (_, f) => f * 2);
  const model = buildDecisionModel(rows, [], { funds });
  const dates = calendar(110), quoteDate = dates[107];
  const quotes = [
    { code: '513100', price: 1.10, nav: 1, navDate: dates[106], quoteTime: `${quoteDate}T15:00:00+08:00`, changePct: 7, turnover: 1000 },
    { code: '513300', price: 1.60, nav: 1, navDate: dates[105], quoteTime: `${dates[106]}T15:00:00+08:00` },
    { code: '159941', price: 1.20, nav: 1, navDate: dates[106], quoteTime: `${quoteDate}T15:00:00+08:00` },
  ];
  const completeQuotes = quotes.map(q => q.code === '513300' ? { ...q, quoteTime: `${quoteDate}T15:00:00+08:00`, navDate: dates[106], price: 1.15 } : q);
  const live = buildDecisionModel(rows, completeQuotes, { funds });
  assert.equal(live.latestSource, 'quote');
  assert.deepEqual(live.latest.map(p => p.code).sort(), ['159941', '513100', '513300']);
  close(live.marketStats.latest, 15);
  close(live.latest.find(p => p.code === '513100')!.priceChange, 7);
  assert.equal(live.points.length, model.points.length);
  assert.deepEqual(live.pairBins, model.pairBins); // A live quote never becomes a historical outcome.
  const partial = buildDecisionModel(rows, quotes, { funds });
  assert.equal(partial.latestSource, 'history'); // Preserve the complete cross-section instead of corrupting its median.
  assert.equal(partial.latest.length, 3);
  const stale = quotes.map(q => ({ ...q, navDate: dates[10], quoteTime: `${dates[11]}T15:00:00+08:00` }));
  const fallback = buildDecisionModel(rows, stale, { funds });
  assert.equal(fallback.latestSource, 'history');
  assert.equal(fallback.latestDate, model.latestDate);
});

test('bin boundaries are exact and forward comparisons require the same future trading date', () => {
  assert.equal(pairBinFor(2.089999)?.key, 'b0');
  assert.equal(pairBinFor(2.09)?.key, 'b1');
  assert.equal(pairBinFor(3.16)?.key, 'b2');
  assert.equal(pairBinFor(5.9)?.key, 'b5');
  assert.equal(pairBinFor(null), null);
  const rows = fixture(150, (i, f) => i === 5 || i === 148 ? f === 0 ? 10 : f === 1 ? -10 : 0 : 0);
  const missingDate = calendar(151)[11]; // Event at index 5 plus 5 sessions.
  const model = buildDecisionModel(rows.filter(r => !(r.code === '513300' && r.date === missingDate)), [], { funds, structuralWindow: 2 });
  const top = model.pairBins.find(b => b.bin.key === 'b5')!;
  assert.equal(top.horizons[5].n, 0); // No nearest-date substitution or immature outcome padding.
  assert.equal(top.horizons[5].winRate, null);
  assert.equal(top.horizons[10].n, 1);
  close(top.horizons[10].mean, (1 / .9 - 1) * 100 - (1 / 1.1 - 1) * 100);
  assert.equal(top.horizons[10].winRate, 100);
  assert.equal(model.pairBinsHighPremium.find(b => b.bin.key === 'b5')!.horizons[10].n, 0);
});

test('historical verification subtracts cost once and compares target return to the actual peer median', () => {
  const rows = fixture(10, (i, f) => i * (f + 1) * 10 / 9);
  const model = buildDecisionModel(rows, [], { funds, structuralWindow: 2 });
  const start = model.dates[0], end = model.dates[9];
  const result = verifySwitch(model, { from: '513100', to: '513300', start, end, costBps: 6 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  close(result.aReturn, 10); close(result.bReturn, 20);
  close(result.excessGross, 10); close(result.excessNet, 9.94);
  close(result.medianReturn, 20); close(result.versusMedian, 0); // Not gross excess minus market median.
  close(result.curve[0].net, -.06);
  assert.equal(result.tradingDays, 9);
  assert.equal(result.milestones.find(p => p.horizon === 30)!.gross, null);
  assert.equal(verifySwitch(model, { from: '513100', to: '513100', start, end }).ok, false);
  assert.equal(verifySwitch(model, { from: '513100', to: '513300', start, end: '2099-01-01' }).ok, false);
});

test('recovery episodes use hysteresis and exclude left-censored starts from empirical statistics', () => {
  const rows = fixture(90, (i, f) => f ? 0 : i < 4 ? -2.2 : i >= 10 && i < 12 ? -2.1 : i >= 12 && i < 15 ? -1.5 : i === 15 ? -1.24 : 0);
  const model = buildDecisionModel(rows, [], { funds, structuralWindow: 2 });
  const profile = model.discountProfiles.find(p => p.code === '513100')!;
  assert.equal(profile.episodes.length, 2);
  assert.equal(profile.episodes[0].leftCensored, true);
  assert.equal(profile.all.leftCensored, 1);
  assert.equal(profile.all.total, 1); assert.equal(profile.all.completed, 1);
  assert.equal(profile.episodes[1].startIndex, 10); assert.equal(profile.episodes[1].endIndex, 15);
  close(profile.all.recovery20.mean, 2.1);
  assert.equal(profile.all.recovery20.winRate, 100);
  assert.equal(profile.suppressPurchase, false);
  assert.equal(signalFor({ relative: -2.5, elastic: -1.2 }), 'A+');
  assert.equal(signalFor({ relative: -1.8, elastic: 0 }), 'A-');
  assert.equal(signalFor({ relative: -2.5, elastic: 2.1 }), 'C');
});

test('mining qualification uses sell-side underperformance, event maturity and structural ratchet veto', () => {
  const spikes = new Set([20, 50, 80, 110, 140, 170, 200, 230]);
  const rows = fixture(260, (i, f) => f === 0 && spikes.has(i) ? 4 : 0);
  const model = buildDecisionModel(rows, [], { funds, structuralWindow: 5 });
  const profile = model.miningProfiles.find(p => p.code === '513100')!;
  assert.equal(profile.qualification, 'qualified');
  assert.equal(profile.sellWin20, 100); assert.equal(profile.sellWin30, 0); // 30-day later spikes recur: no invented sell success.
  close(profile.intervalMonths, 30 / 21);
  close(profile.reversionDaysMedian, 1);
  assert.equal(profile.action, 'occupy');
  const shifted = fixture(260, (i, f) => f === 0 ? (spikes.has(i) ? 4 : 0) + (i >= 190 ? 3 : 0) : 0);
  const stopped = buildDecisionModel(shifted, [], { funds, structuralWindow: 5 }).miningProfiles.find(p => p.code === '513100')!;
  assert.equal(stopped.qualification, 'stop'); assert.equal(stopped.action, 'observe');
});

test('common NAV performance uses the same actual valuation endpoints and reports shorter history honestly', () => {
  const rows = fixture(310, () => 0).filter(r => r.code !== '159941' || r.date >= calendar(311)[101]);
  const dates = calendar(311);
  for (const row of rows) {
    const index = dates.indexOf(row.navDate!);
    const growth = 1 + index / 1000 * (funds.findIndex(f => f.code === row.code) + 1);
    row.nav = growth; row.price = growth;
  }
  const model = buildDecisionModel(rows, [], { funds });
  const nav = model.navPerformance;
  assert.equal(nav.startDate, dates[100]); assert.equal(nav.endDate, dates[309]);
  assert.ok(nav.years! < 1); assert.equal(nav.funds.length, 3);
  const a = nav.funds.find(f => f.code === '513100')!;
  close(a.growth, (1.309 / 1.1 - 1) * 100);
  close(a.annualized, ((1.309 / 1.1) ** (1 / nav.years!) - 1) * 100);
});

test('zero samples cannot produce a probability or recommendation and excluded targets stay excluded', () => {
  const rows = fixture(25, (_, f) => [5, -5, 0][f]);
  const model = buildDecisionModel(rows, [], { funds });
  const decision = getSwitchDecision(model, '513100', ['513300']);
  assert.equal(decision.target?.to, '159941');
  assert.equal(decision.target?.status, 'insufficient');
  assert.equal(decision.target?.stats30.winRate, null);
  assert.equal(decision.target?.expected30Net, null);
  assert.equal(decision.targets.find(p => p.to === '513300')?.excluded, true);
  const stats = summarizeDistribution([null, undefined, Number.NaN]);
  assert.equal(stats.n, 0); assert.equal(stats.mean, null); assert.equal(stats.winRate, null);
});

test('IOPV is a uniform current basis and never contaminates historical percentile or backtest observations', () => {
  const rows = fixture(120, (_, f) => f * 2), dates = calendar(125);
  const quotes = funds.map((f, i) => ({ code: f.code, price: 2 + i * .1, nav: 1, navDate: dates[119], quoteTime: `${dates[122]}T15:00:00+08:00`, iopv: 2, iopvTime: null }));
  const model = buildDecisionModel(rows, quotes, { funds });
  assert.equal(model.latestBasis, 'iopv');
  close(model.marketStats.latest, 5);
  close(model.marketStats.historicalLatest, 2);
  close(model.marketStats.percentileValue, 2);
  close(model.marketStats.percentile, 50);
  assert.ok(model.latest.every(p => p.navDate === undefined && p.referenceTime === null));
  assert.ok(model.latest.every(p => p.delta1 === null && p.delta5 === null && p.relativePercentile === null));
  assert.ok(model.points.every(p => p.source === 'history' && p.nav === 1));
  const mixed = quotes.map((q, i) => i === 2 ? { ...q, iopv: null } : q);
  const fallback = buildDecisionModel(rows, mixed, { funds });
  assert.equal(fallback.latestBasis, 'last_nav');
  assert.ok(fallback.latest.every(p => p.nav === 1));
  const mismatch = mixed.map((q, i) => i === 2 ? { ...q, navDate: dates[118] } : q);
  const preserved = buildDecisionModel(rows, mismatch, { funds });
  assert.equal(preserved.latestBasis, 'historical_prior_nav');
  assert.equal(preserved.latest.length, 3);
});

test('market distribution uses all available history while premium episodes recover relative deviation', () => {
  const model = buildDecisionModel(fixture(300, i => i < 50 ? 10 : 2), [], { funds });
  assert.equal(model.marketStats.sampleCount, 300);
  close(model.marketStats.mean, (50 * 10 + 250 * 2) / 300);
  const rows = fixture(100, (i, f) => f ? 0 : i === 30 ? 4 : i > 30 ? 3 : 0);
  const recovery = buildDecisionModel(rows, [], { funds, structuralWindow: 5 });
  const event = recovery.premiumProfiles.find(p => p.code === '513100')!.episodes.find(e => e.startIndex === 30)!;
  close(event.initialElastic, 4);
  close(event.recovery[20], 1); // Relative moves 4 -> 3; elastic moves 4 -> 0 and is not the recovery statistic.
});

test('signals coalesce once per fund across A-minus, A and A-plus within five sessions', () => {
  const rows = fixture(40, (i, f) => f ? 0 : i === 8 ? -1.8 : i === 9 ? -2.2 : i === 13 ? -2.3 : i === 20 ? -2.4 : 0);
  const model = buildDecisionModel(rows, [], { funds, structuralWindow: 5 });
  const events = model.purchaseSignals.filter(e => e.code === '513100');
  assert.equal(events.length, 2);
  const first = events.find(e => e.startIndex === 8)!;
  assert.equal(first.type, 'A-'); assert.equal(first.occurrences, 3); assert.equal(first.lastIndex, 13);
  assert.equal(events.find(e => e.startIndex === 20)!.occurrences, 1);
});

test('historical stale-NAV outliers keep raw premiums but cannot contaminate the comparable cohort or signals', () => {
  const rows = fixture(110, (_, f) => f === 0 ? 2 : 0);
  const dates = calendar(111), final = rows.find(r => r.code === '513100' && r.date === dates[110])!;
  final.navDate = dates[100]; final.price = 5;
  const model = buildDecisionModel(rows, [], { funds });
  const point = model.latest.find(p => p.code === '513100')!;
  close(point.premium, 400);
  assert.equal(point.relative, null); assert.equal(point.structural, null); assert.equal(point.elastic, null);
  assert.equal(signalFor(point), null);
  assert.equal(model.latestComparableCount, 2);
  assert.equal(model.marketHistory.at(-1)!.count, 2);
  close(model.marketStats.latest, 0);
  const decision = getSwitchDecision(model, '513300');
  assert.equal(decision.target?.status, 'insufficient');
  assert.ok(decision.target?.reason.includes('2/3'));
});
