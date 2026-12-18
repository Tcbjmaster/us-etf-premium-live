import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectPagesData, dailyIsDue, installFetchGuard, mergeHistory, mergeMarket, mergeValuation, mergeVolatility } from '../scripts/collect-pages-data.mjs';

const now = '2026-12-19T04:00:00.000Z';
const oldQuote = { code: '513100', name: '国泰纳指 ETF', price: 2, quoteTime: '2026-12-18T15:00:00+08:00',
  nav: 1.8, navDate: '2026-12-17', iopv: null, premium: 11.111, basis: 'last_nav' };

test('partial ETF refresh keeps a missing NAV with its real date and recalculates the dated premium', () => {
  const previous = { quotes: [oldQuote], fetchedAt: '2026-12-18T09:00:00Z' };
  const incoming = { quotes: [{ ...oldQuote, price: 2.1, quoteTime: '2026-12-19T11:30:00+08:00', nav: null, navDate: null }], errors: [] };
  const next = mergeMarket(previous, incoming, now);
  assert.equal(next.accepted, 1);
  assert.equal(next.value.quotes[0].navDate, '2026-12-17');
  assert.equal(next.value.quotes[0].quoteTime, '2026-12-19T11:30:00+08:00');
  assert.ok(Math.abs(next.value.quotes[0].premium - (2.1 / 1.8 - 1) * 100) < 1e-10);
  assert.equal(next.value.quotes[0].navRetained, true);
  assert.equal(next.value.stale, true);
});

test('older ETF quote/NAV responses do not replace newer published observations', () => {
  const previous = { quotes: [oldQuote], fetchedAt: '2026-12-18T09:00:00Z' };
  const next = mergeMarket(previous, { quotes: [{ ...oldQuote, price: 1, quoteTime: '2026-12-16T15:00:00+08:00', navDate: '2026-12-16' }] }, now);
  assert.equal(next.accepted, 0);
  assert.equal(next.value, previous);
  assert.equal(next.value.fetchedAt, previous.fetchedAt);
});

test('partial historical refresh preserves failed funds and the older archive range', () => {
  const previous = { basis: 'same_day_close_nav', fetchedAt: '2026-12-01T00:00:00Z', rows: [
    { code: '513100', date: '2026-11-30', navDate: '2026-11-30', price: 2, nav: 1.8 },
    { code: '159941', date: '2026-11-30', navDate: '2026-11-30', price: 1.5, nav: 1.3 },
  ] };
  const next = mergeHistory(previous, { basis: previous.basis, rows: [
    { code: '513100', date: '2026-12-18', navDate: '2026-12-18', price: 2.1, nav: 1.9 },
  ] }, now, 'nasdaq');
  assert.equal(next.value.rows.length, 3);
  assert.equal(next.value.coverage['159941'].end, '2026-11-30');
  assert.equal(next.value.coverage['513100'].start, '2026-11-30');
  assert.equal(next.value.coverage['513100'].end, '2026-12-18');
  assert.equal(next.value.fetchedAtByCode['159941'], previous.fetchedAt);
  assert.equal(next.value.partial, true);
});

test('a later completed daily close beats an older intraday quote without shrinking history', () => {
  const previous = { fetchedAt: '2026-12-18T23:00:00Z', series: [{ symbol: 'VIX', history: [{ date: '2026-12-18', close: 20 }],
    quote: { symbol: 'VIX', value: 20, asOf: '2026-12-18', delayLabel: '日收盘归档 · 非盘中报价' }, coverage: { end: '2026-12-18', count: 1 } }] };
  const next = mergeVolatility(previous, { quotes: [{ symbol: 'VIX', value: 19, asOf: '2026-12-18T19:00:00Z' }] }, now);
  assert.equal(next.accepted, 0);
  assert.equal(next.value, previous);
});

test('quote-only updates preserve the historical collection timestamp', () => {
  const previous = { fetchedAt: '2026-12-18T23:00:00Z', series: [{ symbol: 'VIX', history: [{ date: '2026-12-17', close: 20 }],
    quote: { symbol: 'VIX', value: 20, asOf: '2026-12-17' }, coverage: { end: '2026-12-17', count: 1 } }] };
  const next = mergeVolatility(previous, { quotes: [{ symbol: 'VIX', value: 21, asOf: '2026-12-18T19:00:00Z' }] }, now);
  assert.equal(next.value.fetchedAt, previous.fetchedAt);
  assert.equal(next.value.quoteFetchedAt, now);
  assert.deepEqual(next.value.series[0].history, previous.series[0].history);
});

test('valuation series refuse methodology changes while accepting compatible daily observations', () => {
  const previous = { symbol: 'SPX', trailing: { id: 'monthly-v1', history: [{ date: '2026-11-30', value: 25 }] },
    dailyTrailing: { id: 'daily-v1', history: [{ date: '2026-12-17', value: 24 }] },
    forward: { id: 'forward-v1', history: [{ date: '2026-12-17', value: 20 }] } };
  const next = mergeValuation(previous, { symbol: 'SPX', warnings: [],
    trailing: { id: 'different-method', history: [{ date: '2026-12-18', value: 40 }] },
    dailyTrailing: { id: 'daily-v1', history: [{ date: '2026-12-18', value: 24.2 }] },
    forward: { id: 'forward-v1', history: [] } }, now, 'SPX');
  assert.equal(next.value.trailing, previous.trailing);
  assert.equal(next.value.forward, previous.forward);
  assert.deepEqual(next.value.dailyTrailing.history.map(row => row.date), ['2026-12-17', '2026-12-18']);
  assert.equal(next.value.stale, true);
});

test('daily work waits for the next Shanghai morning and retries source failure no more than every six hours', () => {
  assert.equal(dailyIsDue(null, now), true);
  assert.equal(dailyIsDue({ lastDailyAttemptAt: '2026-12-19T01:45:00Z' }, now), false);
  assert.equal(dailyIsDue({ lastDailyAttemptAt: '2026-12-18T01:45:00Z', lastDailySuccessAt: '2026-12-18T01:45:00Z' }, '2026-12-19T00:00:00Z'), false);
  assert.equal(dailyIsDue({ lastDailyAttemptAt: '2026-12-18T01:45:00Z', lastDailySuccessAt: '2026-12-18T01:45:00Z' }, now), true);
  assert.equal(dailyIsDue({ lastDailyAttemptAt: '2026-12-19T01:45:00Z', lastDailySuccessAt: '2026-12-19T01:45:00Z' }, now), false);
});

test('an early successful deployment still refreshes after the same Shanghai day 09:30 close-data slot', () => {
  const early = { lastDailyAttemptAt: '2026-12-18T17:16:00Z', lastDailySuccessAt: '2026-12-18T17:16:00Z' };
  assert.equal(dailyIsDue(early, '2026-12-19T01:29:59Z'), false);
  assert.equal(dailyIsDue(early, '2026-12-19T01:30:00Z'), true);
  const shortlyBefore = { lastDailyAttemptAt: '2026-12-19T00:30:00Z', lastDailySuccessAt: '2026-12-19T00:30:00Z' };
  assert.equal(dailyIsDue(shortlyBefore, '2026-12-19T01:30:00Z'), true);
  // A failed 08:30 attempt retains its six-hour cooldown, unlike a success.
  assert.equal(dailyIsDue({ ...early, lastDailyAttemptAt: shortlyBefore.lastDailyAttemptAt }, '2026-12-19T01:30:00Z'), false);
  assert.equal(dailyIsDue({ ...early, lastDailyAttemptAt: shortlyBefore.lastDailyAttemptAt }, '2026-12-19T06:30:00Z'), true);
});

test('a wholly failed refresh preserves archive bytes and lastSuccessAt, but publishes the failed attempt in all destinations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'etf-collector-'));
  try {
    await mkdir(join(root, 'data'));
    const market = JSON.stringify({ quotes: [oldQuote], fetchedAt: '2026-12-18T09:00:00Z' });
    await writeFile(join(root, 'data/market.json'), market);
    await writeFile(join(root, 'data/volatility.json'), JSON.stringify({ series: [], fetchedAt: '2026-12-18T09:00:00Z' }));
    await writeFile(join(root, 'data/update-status.json'), JSON.stringify({ lastSuccessAt: '2026-12-18T09:00:00Z', datasets: {
      market: { lastSuccessAt: '2026-12-18T09:00:00Z' }, volatility: { lastSuccessAt: '2026-12-18T09:00:00Z' },
    } }));
    const reject = async () => { throw new Error('HTTP 403'); };
    const { status } = await collectPagesData({ root, mode: 'quotes', now, guardFetch: false, providers: { getMarket: reject, getVolatilityQuotes: reject } });
    assert.equal(await readFile(join(root, 'data/market.json'), 'utf8'), market);
    assert.equal(status.lastSuccessAt, '2026-12-18T09:00:00Z');
    assert.equal(status.datasets.market.lastSuccessAt, '2026-12-18T09:00:00Z');
    assert.equal(status.datasets.market.outcome, 'failed');
    assert.equal(status.datasets.market.sourceDates['513100:quote'], oldQuote.quoteTime);
    for (const path of ['data', 'public/data', 'source/public/data']) {
      assert.deepEqual(JSON.parse(await readFile(join(root, path, 'update-status.json'), 'utf8')), status);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('public fetch guard does not retry a denied origin or repeat identical downloads', async () => {
  const native = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async url => { requests++; return new Response('body', { status: url.includes('denied') ? 403 : 200 }); };
  const restore = installFetchGuard();
  try {
    assert.equal((await fetch('https://example.test/denied')).status, 403);
    await assert.rejects(fetch('https://example.test/second'), /访问拒绝/);
    const [a, b] = await Promise.all([fetch('https://other.test/data'), fetch('https://other.test/data')]);
    assert.equal(await a.text(), 'body');
    assert.equal(await b.text(), 'body');
    assert.equal(requests, 2);
  } finally { restore(); globalThis.fetch = native; }
});
