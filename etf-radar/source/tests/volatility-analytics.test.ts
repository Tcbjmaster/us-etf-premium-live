import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Native Node type stripping needs the explicit source extension.
import { alignVolatilityPair, runVolatilityBacktest, pearsonCorrelation, type DailyPrice } from '../lib/volatility-analytics.ts';

function dates(count: number, start = '2020-01-02'): string[] {
  const result: string[] = [], day = new Date(`${start}T00:00:00Z`);
  while (result.length < count) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) result.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return result;
}
function rows(values: number[], calendar = dates(values.length)): DailyPrice[] { return values.map((close, index) => ({ date: calendar[index], close })); }
const closeTo = (actual: number | null, expected: number, tolerance = 1e-8) => assert.ok(actual !== null && Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);

test('exact-date pairing rejects bad values and duplicates without shrinking the benchmark calendar', () => {
  const calendar = dates(6);
  const equity = rows([100, 110, 140, 120, 115, 125], calendar);
  const volatility = rows([10, 11, 12, 13, 14, 15], calendar).filter((_, i) => i !== 2);
  volatility.push({ date: '2020-02-30', close: 10 }, { date: calendar[0], close: 99 }, { date: '2020-01-20', close: 0 });
  const model = alignVolatilityPair(volatility, equity);
  assert.equal(model.points.length, 5);
  assert.equal(model.equity.length, 6);
  assert.equal(model.points[0].volatilityClose, 10);
  assert.equal(model.points.find(point => point.date === calendar[3])!.equityReturn1, null);
  // The missing volatility date was the equity peak and must still affect drawdown.
  closeTo(model.points.find(point => point.date === calendar[3])!.equityDrawdown, (120 / 140 - 1) * 100);
  assert.equal(model.coverage.fullRequestedHistory, false);
  assert.ok(model.warnings.some(warning => warning.includes('3 条')));
});

test('correlation uses equity returns and volatility changes, with zero variance left unknown', () => {
  const increments = [1, -2, 3, -1, 2, -3, 1, 2, -1];
  const prices = [100], volatility = [30];
  for (const change of increments) { prices.push(prices.at(-1)! * (1 + change / 100)); volatility.push(volatility.at(-1)! - change); }
  const model = alignVolatilityPair(rows(volatility), rows(prices), { correlationWindow: 3 });
  closeTo(model.stats.correlation, -1);
  closeTo(model.points.at(-1)!.rollingCorrelation, -1);
  assert.equal(model.points[2].rollingCorrelation, null);
  assert.equal(model.points[0].equityNormalized, 100);
  assert.equal(model.points[0].volatilityNormalized, 100);
  assert.equal(pearsonCorrelation([1, 1, 1], [2, 3, 4]), null);
});

test('signal buys the next benchmark close, then holds 21 observations and pays cost exactly once', () => {
  const calendar = dates(32), prices = Array(32).fill(130), volatility = Array(32).fill(21);
  prices[0] = prices[1] = prices[2] = 100; prices[24] = 156;
  volatility[0] = volatility[1] = 19;
  const model = alignVolatilityPair(rows(volatility, calendar), rows(prices, calendar));
  const result = runVolatilityBacktest(model, { rule: 'cross_up', threshold: 20, holdingDays: 21, costBps: 100 });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].signalDate, calendar[2]);
  assert.equal(result.events[0].entryDate, calendar[3]);
  assert.equal(result.events[0].entryPrice, 130);
  assert.equal(result.events[0].forward[21]!.exitDate, calendar[24]);
  closeTo(result.events[0].forward[21]!.gross, 20);
  closeTo(result.events[0].forward[21]!.net, 18.8);
  closeTo(result.equityCurve[3].strategy, 99);
  closeTo(result.summary.strategyReturn, 18.8);
  assert.equal(result.trades[0].status, 'closed');
});

test('missing volatility dates neither create crossing signals nor compress holding periods', () => {
  const calendar = dates(35), prices = rows(Array(35).fill(100), calendar);
  const missingCross = rows(Array.from({ length: 35 }, (_, i) => i === 0 ? 19 : 21), calendar).filter((_, i) => i !== 1);
  const none = runVolatilityBacktest(alignVolatilityPair(missingCross, prices), { rule: 'cross_up', threshold: 20 });
  assert.equal(none.events.length, 0);
  const validCross = rows(Array.from({ length: 35 }, (_, i) => i <= 1 ? 19 : 21), calendar).filter((_, i) => i !== 7 && i !== 8);
  const result = runVolatilityBacktest(alignVolatilityPair(validCross, prices), { rule: 'cross_up', threshold: 20 });
  assert.equal(result.events[0].forward[21]!.exitDate, calendar[24]);
});

test('unfinished forward windows and a signal without a next close remain pending', () => {
  const calendar = dates(12), prices = rows(Array(12).fill(100), calendar);
  const result = runVolatilityBacktest(alignVolatilityPair(rows([19, 21, 21, 19, 19, 19, 19, 19, 19, 19, 19, 21], calendar), prices), { rule: 'cross_up', threshold: 20, holdingDays: 21 });
  assert.equal(result.events.length, 2);
  assert.equal(result.events[1].entryDate, null);
  assert.equal(result.events[1].entryPrice, null);
  assert.equal(result.events[0].forward[21], null);
  assert.equal(result.forwardStats[21].n, 0);
  assert.equal(result.forwardStats[21].winRate, null);
  assert.equal(result.summary.openTrades, 1);
  assert.equal(result.summary.closedTrades, 0);
});

test('strategy ignores overlapping entries while event study retains signals, and marks open positions', () => {
  const calendar = dates(40), levels = Array(40).fill(19);
  levels[2] = levels[5] = levels[27] = 21;
  const result = runVolatilityBacktest(alignVolatilityPair(rows(levels, calendar), rows(Array(40).fill(100), calendar)), { rule: 'cross_up', threshold: 20, holdingDays: 21, costBps: 100 });
  assert.equal(result.events.length, 3);
  assert.equal(result.trades.length, 2);
  assert.equal(result.summary.closedTrades, 1);
  assert.equal(result.summary.openTrades, 1);
  assert.equal(result.trades[0].entryDate, calendar[3]);
  assert.equal(result.trades[1].entryDate, calendar[28]);
  closeTo(result.equityCurve.at(-1)!.strategy, 98.01);
  closeTo(result.summary.strategyMaxDrawdown, -1.99);
  closeTo(result.summary.exposurePct, 32 / 39 * 100);
});

test('cross-down means returning to or below the threshold after being strictly above it', () => {
  const levels = [20, 21, 20, 19, 21, 20];
  const result = runVolatilityBacktest(alignVolatilityPair(rows(levels), rows(levels.map(() => 100))), { rule: 'cross_down', threshold: 20 });
  assert.deepEqual(result.events.map(event => event.signalDate), [dates(6)[2], dates(6)[5]]);
});

test('video-inspired pullback uses past peaks, two declining closes, edge trigger, and a cooldown', () => {
  const calendar = dates(70), levels = Array(70).fill(10);
  levels[19] = 30; levels[20] = 25; levels[21] = 23; levels[22] = 20;
  levels[23] = 21; levels[24] = 19; levels[25] = 18;
  levels[35] = 100;
  const model = alignVolatilityPair(rows(levels, calendar), rows(Array(70).fill(100), calendar));
  const result = runVolatilityBacktest(model, { rule: 'peak_pullback', threshold: 20, pullbackPct: 20, peakLookback: 20, declineDays: 2, cooldownDays: 20 });
  assert.equal(result.events[0].signalDate, calendar[21]);
  assert.equal(result.events.filter(event => event.signalIndex <= 25).length, 1);
  assert.equal(result.events[0].entryDate, calendar[22]);
  closeTo(model.points[21].retreat20Pct, (1 - 23 / 30) * 100);
  const prefix = alignVolatilityPair(rows(levels.slice(0, 25), calendar), rows(Array(25).fill(100), calendar));
  const early = runVolatilityBacktest(prefix, { rule: 'peak_pullback', threshold: 20, pullbackPct: 20, peakLookback: 20, declineDays: 2, cooldownDays: 20 });
  assert.equal(early.events[0].signalDate, result.events[0].signalDate);
  assert.deepEqual(prefix.points[21], model.points[21]);
});

test('slope acceleration and rising floors are trailing-only, with incomplete windows unknown', () => {
  const levels = [10, 11, 12, 13, 14, 15, 17, 19, 21, 23];
  const model = alignVolatilityPair(rows(levels), rows(Array(10).fill(100)));
  closeTo(model.points[9].volatilitySlope5, 2);
  closeTo(model.points[9].volatilityAcceleration5, 1);
  closeTo(model.points[9].volatilityChange5Pct, (23 / 14 - 1) * 100);
  assert.equal(model.points[8].volatilityAcceleration5, null);
  assert.equal(model.points[9].floor20ChangePct, null);
  const floors = alignVolatilityPair(rows([...Array(20).fill(10), ...Array(20).fill(15)]), rows(Array(40).fill(100)));
  closeTo(floors.points[39].floor20ChangePct, 50);
  assert.equal(floors.points[38].floor20ChangePct, null);
});

test('CAGR uses actual calendar years and no-signal strategies stay in cash', () => {
  const calendar = dates(270), prices = Array.from({ length: 270 }, (_, i) => 100 + i / 269 * 100);
  const model = alignVolatilityPair(rows(Array(270).fill(15), calendar), rows(prices, calendar));
  const result = runVolatilityBacktest(model, { rule: 'cross_up', threshold: 20 });
  assert.equal(result.summary.tradeCount, 0);
  assert.equal(result.summary.strategyReturn, 0);
  assert.equal(result.summary.strategyCagr, 0);
  closeTo(result.summary.benchmarkCagr, (2 ** (1 / result.summary.years) - 1) * 100);
  assert.equal(result.forwardStats[252].n, 0);
  assert.ok(result.unconditionalStats[252].n > 0);
});

test('a short VXN-like series never claims 30-year coverage and sparse endpoints are insufficient', () => {
  const sparse = [{ date: '1996-12-02', close: 100 }, { date: '2026-12-01', close: 200 }];
  const model = alignVolatilityPair(sparse, sparse, { years: 30 });
  assert.equal(model.coverage.fullRequestedHistory, false);
  assert.ok(model.coverage.years > 29.9);
  const short = alignVolatilityPair([{ date: '2001-02-02', close: 25 }, { date: '2026-12-01', close: 20 }], sparse.concat({ date: '2001-02-02', close: 110 }));
  assert.equal(short.coverage.start, '2001-02-02');
  assert.equal(short.coverage.fullRequestedHistory, false);
});

test('valid research pullback parameters remain exact instead of silently changing displayed inputs', () => {
  const model = alignVolatilityPair(rows(Array(50).fill(20)), rows(Array(50).fill(100)));
  for (const pullbackPct of [.1, .5, 20, 95.5, 99.9]) {
    const result = runVolatilityBacktest(model, { rule: 'peak_pullback', threshold: 20, pullbackPct });
    assert.equal(result.options.pullbackPct, pullbackPct);
  }
});
