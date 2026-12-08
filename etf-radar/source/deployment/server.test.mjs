import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { createRadarServer, listenConfiguration, nextValuationRun } from './server.mjs';

const fetchedAt = '2026-11-28T16:22:00Z';
const history = { rows: [
  { date: '2026-11-25', navDate: '2026-11-25', code: '513100', price: 2, nav: 1.9 },
  { date: '2026-11-26', navDate: '2026-11-26', code: '513100', price: 2.1, nav: 1.91 },
  { date: '2026-11-26', navDate: '2026-11-26', code: '159941', price: 3, nav: 2.8 },
], fetchedAt, source: [], errors: [], basis: 'same_day_close_nav', coverage: {} };
const quotes = { quotes: [{ code: '513100', price: 2.1, quoteTime: '2026-11-27T15:00:00+08:00', navDate: '2026-11-26' }], fetchedAt, errors: [], source: [] };
const indexArchive = { fetchedAt, errors: [], series: [{ symbol: 'VIX', history: [{ date: '2026-11-25', close: 22.1 }], quote: { symbol: 'VIX', value: 22.1, asOf: '2026-11-25T21:15:00Z', delayLabel: '日终归档' }, coverage: { start: '2026-11-25', end: '2026-11-25', count: 1 } }] };

async function fixture(t, providers) {
  const directory = await mkdtemp(join(tmpdir(), 'etf-portable-test-'));
  const publicDirectory = join(directory, 'public');
  await mkdir(join(publicDirectory, 'data'), { recursive: true });
  await mkdir(join(publicDirectory, 'assets'));
  await writeFile(join(publicDirectory, 'index.html'), '<!doctype html><title>ETF 溢价雷达</title>');
  await writeFile(join(publicDirectory, 'assets', 'index-abcdefgh.js'), 'export {};');
  await writeFile(join(publicDirectory, 'data', 'market.json'), JSON.stringify(quotes));
  await writeFile(join(publicDirectory, 'data', 'volatility.json'), JSON.stringify(indexArchive));
  for (const group of ['nasdaq', 'sp500']) await writeFile(join(publicDirectory, 'data', `history-${group}.json`), JSON.stringify(history));
  for (const group of ['nasdaq', 'sp500']) await writeFile(join(publicDirectory, 'data', `decision-history-${group}.json`), JSON.stringify({ ...history, basis: 'previous_available_nav', rows: history.rows.map(row => ({ ...row, navDate: '2026-11-24' })) }));
  await writeFile(join(directory, 'secret.txt'), 'secret');
  await symlink(join(directory, 'secret.txt'), join(publicDirectory, 'escape.txt'));
  const server = await createRadarServer({ publicDirectory, providers, logger: { error() {} } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); await rm(directory, { recursive: true, force: true }); });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  return { url, port: address.port };
}

test('serves app and local assets, provides HEAD/health, blocks paths outside public and unknown APIs', async t => {
  const { url, port } = await fixture(t, { getMarket: async () => quotes, getHistory: async () => history });
  const home = await fetch(url);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /ETF 溢价雷达/);
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  const asset = await fetch(`${url}/assets/index-abcdefgh.js`, { method: 'HEAD' });
  assert.equal(asset.status, 200);
  assert.equal(await asset.text(), '');
  assert.match(asset.headers.get('cache-control'), /immutable/);
  assert.match(asset.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  assert.equal((await fetch(`${url}/api/unknown`)).status, 404);
  assert.equal((await fetch(`${url}/data/missing.json`)).status, 404);
  assert.equal((await fetch(`${url}/escape.txt`)).status, 404);
  assert.equal((await fetch(`${url}/.env`)).status, 404);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  const traversal = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/%2e%2e/secret.txt' }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(traversal, 404);
});

test('validates requests and coalesces history across window sizes without changing timestamps', async t => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { url } = await fixture(t, { getMarket: async () => quotes, getHistory: async (group, days) => {
    calls++; assert.equal(group, 'nasdaq'); assert.equal(days, 800); await gate; return history;
  } });
  for (const query of ['market=x', 'days=0', 'days=801', 'days=1.5', 'days=NaN', 'days=']) {
    assert.equal((await fetch(`${url}/api/history?${query}`)).status, 400);
  }
  const first = fetch(`${url}/api/history?market=nasdaq&days=1`);
  const second = fetch(`${url}/api/history?market=nasdaq&days=2`);
  await new Promise(resolve => setTimeout(resolve, 40));
  release();
  const [one, two] = await Promise.all([first.then(r => r.json()), second.then(r => r.json())]);
  assert.equal(calls, 1);
  assert.equal(one.rows.length, 2);
  assert.equal(two.rows.length, 3);
  assert.equal(one.fetchedAt, fetchedAt);
  assert.equal(one.coverage['513100'].count, 1);
  assert.equal(one.coverage['513100'].start, '2026-11-26');
  assert.equal(history.rows.length, 3);
});

test('source failures expose clearly labelled archives while preserving source dates', async t => {
  const { url } = await fixture(t, { getMarket: async () => ({ quotes: [], errors: ['source down'] }), getHistory: async () => { throw new Error('source down'); } });
  const market = await (await fetch(`${url}/api/market`)).json();
  assert.equal(market.stale, true);
  assert.equal(market.snapshot, true);
  assert.equal(market.fetchedAt, fetchedAt);
  assert.equal(market.quotes[0].quoteTime, quotes.quotes[0].quoteTime);
  const response = await fetch(`${url}/api/history?days=1`);
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  const data = await response.json();
  assert.equal(data.stale, true);
  assert.equal(data.snapshot, true);
  assert.equal(data.fetchedAt, fetchedAt);
  assert.equal(data.rows[0].navDate, '2026-11-26');
  assert.match(data.errors[0], /归档/);
});

test('startup configuration accepts public hosting ports and rejects malformed settings', () => {
  assert.deepEqual(listenConfiguration({}), { host: '0.0.0.0', port: 8080 });
  assert.deepEqual(listenConfiguration({ HOST: '127.0.0.1', PORT: '3000' }), { host: '127.0.0.1', port: 3000 });
  for (const port of ['0', '65536', '-1', '3.5', 'x']) assert.throws(() => listenConfiguration({ PORT: port }));
  assert.throws(() => listenConfiguration({ HOST: 'bad host' }));
});


test('decision history uses its own source and archive, without leaking same-day NAV basis', async t => {
  let called = 0;
  const decision = { ...history, basis: 'previous_available_nav', rows: history.rows.map(row => ({ ...row, navDate: '2026-11-24' })) };
  const { url } = await fixture(t, { getMarket: async () => quotes, getHistory: async () => history, getDecisionHistory: async () => { called++; return decision; } });
  const data = await (await fetch(`${url}/api/decision-history?market=nasdaq&days=1`)).json();
  assert.equal(called, 1);
  assert.equal(data.basis, 'previous_available_nav');
  assert.ok(data.rows.every(row => row.navDate < row.date));
  assert.equal(data.rows.length, 2);
  assert.equal((await fetch(`${url}/api/decision-history?days=0`)).status, 400);
  const { url: fallbackUrl } = await fixture(t, { getMarket: async () => quotes, getHistory: async () => history, getDecisionHistory: async () => { throw new Error('offline'); } });
  const fallback = await (await fetch(`${fallbackUrl}/api/decision-history`)).json();
  assert.equal(fallback.basis, 'previous_available_nav');
  assert.equal(fallback.snapshot, true);
  assert.equal(fallback.fetchedAt, fetchedAt);
});

test('index endpoint isolates quotes from history and preserves archived source times on failure', async t => {
  const indexQuote = { symbol: 'VIX', value: 23.4, asOf: '2026-11-27T20:45:00Z', delayLabel: '延迟行情' };
  const { url } = await fixture(t, {
    getVolatility: async () => indexArchive,
    getVolatilityQuotes: async () => ({ quotes: [indexQuote], fetchedAt, errors: [] }),
  });
  const full = await (await fetch(`${url}/api/volatility`)).json();
  assert.equal(full.series[0].history[0].date, '2026-11-25');
  const current = await (await fetch(`${url}/api/volatility?view=quotes`)).json();
  assert.deepEqual(current.quotes, [indexQuote]);
  assert.equal(current.series, undefined);
  assert.equal((await fetch(`${url}/api/volatility?view=invalid`)).status, 400);
  const { url: offline } = await fixture(t, { getVolatility: async () => { throw Error('offline'); }, getVolatilityQuotes: async () => { throw Error('offline'); } });
  for (const view of ['all', 'quotes']) {
    const response = await fetch(`${offline}/api/volatility?view=${view}`);
    const fallback = await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.equal(fallback.stale, true);
    assert.equal(fallback.fetchedAt, fetchedAt);
    assert.equal((view === 'all' ? fallback.series[0].quote : fallback.quotes[0]).asOf, '2026-11-25T21:15:00Z');
  }
});

test('scheduled collection runs at Shanghai 09:30 after US weekdays', () => {
  for (const [now, next] of [
    ['2026-12-01T01:29:59Z', '2026-12-01T01:30:00.000Z'],
    ['2026-12-01T01:30:00Z', '2026-12-02T01:30:00.000Z'],
    ['2026-12-05T02:00:00Z', '2026-12-08T01:30:00.000Z'],
    ['2026-12-06T23:00:00Z', '2026-12-08T01:30:00.000Z'],
  ]) assert.equal(nextValuationRun(new Date(now)).toISOString(), next);
});

test('startup archives both valuations without visitors, and a restart recovers observed dates on source failure', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'etf-valuation-persistence-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const publicDirectory = join(directory, 'public');
  const valuationDirectory = join(directory, 'state');
  await mkdir(join(publicDirectory, 'data'), { recursive: true });

  const data = (symbol, date, value) => ({
    symbol, fetchedAt: date + 'T20:00:00Z', warnings: [],
    trailing: { id: symbol + '-ttm', history: [{ date, value }] },
    dailyTrailing: { id: symbol + '-daily-ttm', history: [{ date, value: value + 2 }] },
    forward: { id: symbol + '-ntm', history: [{ date, value: value - 1 }] },
  });
  for (const [symbol, filename] of [['SPX','valuation-sp.json'],['NDX','valuation-ndx.json']]) {
    await writeFile(join(publicDirectory, 'data', filename), JSON.stringify(data(symbol, '2025-01-02', 24)));
  }
  const opened = new Set();
  t.after(async () => {
    for (const server of opened) await new Promise(resolve => server.close(resolve));
  });
  async function start(fail) {
    const source = symbol => async () => {
      if (fail) throw new Error('source unavailable');
      return data(symbol, '2025-02-03', 25);
    };
    const server = await createRadarServer({
      publicDirectory, valuationDirectory, providers: {}, backgroundValuations: !fail,
      valuationProviders: { SPX: source('SPX'), NDX: source('NDX') },
      // Each import gets a fresh in-memory cache, reproducing a process restart.
      valuationService: await import('../lib/valuation-service.ts?process=' + Number(fail)),
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    opened.add(server);
    return server;
  }
  const first = await start(false);
  for (const symbol of ['spx', 'ndx']) {
    const file = join(valuationDirectory, 'valuation-' + symbol + '.json');
    let saved;
    for (let attempt = 0; attempt < 60 && !saved; attempt++) {
      try { saved = JSON.parse(await readFile(file, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    assert.deepEqual(saved?.trailing.history.map(row => row.date), ['2025-01-02','2025-02-03']);
    assert.deepEqual(saved?.dailyTrailing.history.map(row => row.date), ['2025-01-02','2025-02-03']);
  }
  await new Promise(resolve => first.close(resolve));
  opened.delete(first);
  const second = await start(true);
  const url = 'http://127.0.0.1:' + second.address().port;
  const recovered = await (await fetch(url + '/api/valuation?symbol=NDX')).json();
  assert.equal(recovered.stale, true);
  assert.deepEqual(recovered.dailyTrailing.history.at(-1), { date: '2025-02-03', value: 27 });
  const status = await (await fetch(url + '/api/valuation-archive?symbol=NDX&view=latest')).json();
  assert.equal(status.durable, true);
  assert.equal(status.status, 'source-unavailable');
  assert.deepEqual(status.tracks.dailyTrailing, { method: 'NDX-daily-ttm', count: 2, firstDate: '2025-01-02', lastDate: '2025-02-03', latestValue: 27 });
  assert.equal((await fetch(url + '/api/valuation-archive?symbol=NDX&view=sync')).status, 503);
  assert.equal(recovered.fetchedAt, '2025-02-03T20:00:00Z');
  assert.deepEqual(recovered.forward.history.at(-1), { date: '2025-02-03', value: 24 });
});
