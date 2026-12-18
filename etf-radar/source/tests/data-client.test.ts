import assert from 'node:assert/strict';
import test from 'node:test';
import { createDataClient, resolveAssetUrl } from '../lib/data-client.ts';

test('nested Pages paths keep all data local and preserve the actual source times', async () => {
  const documentBaseURI = 'https://example.github.io/us-etf-premium-live/etf-radar/?view=1#volatility';
  assert.equal(resolveAssetUrl('/data/valuation-chart-SPX.svg', './', documentBaseURI), 'https://example.github.io/us-etf-premium-live/etf-radar/data/valuation-chart-SPX.svg');
  const sourceTime = '2026-12-01T20:15:00Z';
  const requested: string[] = [];
  const payload = { fetchedAt: sourceTime, series: [{ symbol: 'VIX', quote: { symbol: 'VIX', value: 21, asOf: sourceTime } }] };
  const client = createDataClient({ archive: true, baseUrl: './', documentBaseURI,
    fetchImpl: (async input => { requested.push(String(input)); return Response.json(payload); }) as typeof fetch });
  const response = await client('/api/volatility?view=quotes');
  const result = await response.json();
  const requestedUrl = new URL(requested[0]);
  assert.equal(requestedUrl.origin + requestedUrl.pathname, 'https://example.github.io/us-etf-premium-live/etf-radar/data/volatility.json');
  assert.match(requestedUrl.searchParams.get('_v') ?? '', /^\d+$/, 'published files must avoid a stale CDN cache key');
  assert.deepEqual(result.quotes, [payload.series[0].quote]);
  assert.equal(result.fetchedAt, sourceTime);
  assert.equal(result.snapshot, true);
  assert.equal(result.stale, true);
  assert.equal((await client('/api/valuation-archive?symbol=SPX')).status, 404);
  assert.equal((await client('/api/valuation?symbol=BAD')).status, 400);
  assert.equal(requested.length, 1, 'unsupported API requests must not leak to a nonexistent backend');
});

test('dynamic mode retains real API queries; archive windows are cut per fund and failures stay failures', async () => {
  const requested: string[] = [];
  const options = { baseUrl: '/', documentBaseURI: 'https://example.com/#overview',
    fetchImpl: (async input => { requested.push(String(input)); return Response.json({ fetchedAt: '2026-12-01', rows: [
      { code: 'A', date: '2026-11-30' }, { code: 'B', date: '2026-11-30' }, { code: 'A', date: '2026-12-01' }, { code: 'B', date: '2026-12-01' },
    ] }); }) as typeof fetch };
  await createDataClient({ ...options, archive: false })('/api/history?market=sp500&days=1');
  assert.equal(requested[0], 'https://example.com/api/history?market=sp500&days=1');
  const result = await (await createDataClient({ ...options, archive: true })('/api/history?market=sp500&days=1')).json();
  assert.deepEqual(result.rows, [{ code: 'A', date: '2026-12-01' }, { code: 'B', date: '2026-12-01' }]);
  assert.equal(result.fetchedAt, '2026-12-01');
  assert.deepEqual(result.coverage.A, { start: '2026-12-01', end: '2026-12-01', count: 1 });
  const unavailable = createDataClient({ ...options, archive: true, fetchImpl: (async () => new Response('', { status: 404 })) as typeof fetch });
  assert.equal((await unavailable('/api/market')).status, 404);
});

test('quote-only updates keep quote collection time separate from historical collection time', async () => {
  const historyTime = '2026-12-18T01:00:00Z';
  const quoteTime = '2026-12-19T00:15:00Z';
  const sourceTime = '2026-12-18T21:00:00Z';
  const payload = { fetchedAt: historyTime, quoteFetchedAt: quoteTime, series: [{ symbol: 'VIX', quote: { symbol: 'VIX', value: 21, asOf: sourceTime } }] };
  const client = createDataClient({ archive: true, baseUrl: './', documentBaseURI: 'https://example.github.io/project/etf-radar/',
    fetchImpl: (async () => Response.json(payload)) as typeof fetch });
  const quotes = await (await client('/api/volatility?view=quotes')).json();
  const history = await (await client('/api/volatility')).json();
  assert.equal(quotes.fetchedAt, quoteTime);
  assert.equal(quotes.quotes[0].asOf, sourceTime);
  assert.equal(history.fetchedAt, historyTime);
  assert.equal(history.quoteFetchedAt, quoteTime);
});
