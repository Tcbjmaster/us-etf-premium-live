import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Node's native type stripping resolves the source extension.
import { parseCboeHistory, parseFredHistory, parseYahooHistory, parseYahooQuote, selectLatestQuote, newYorkDate } from '../lib/volatility-data.ts';

test('official CSV parsing rejects invalid dates, missing/nonpositive values and preserves real gaps', () => {
  const cboe = parseCboeHistory('DATE,OPEN,HIGH,LOW,CLOSE\n02/28/2024,12,14,11,13\n02/30/2024,1,2,1,2\n03/01/2024,12,14,11,0\n03/04/2024,12,14,11,14');
  assert.deepEqual(cboe, [{date:'2024-02-28',open:12,close:13},{date:'2024-03-04',open:12,close:14}]);
  assert.deepEqual(parseFredHistory('observation_date,VXNCLS\n2001-02-02,54.89\n2001-02-05,.\n2001-02-06,53.68', 'VXNCLS'), [{date:'2001-02-02',close:54.89},{date:'2001-02-06',close:53.68}]);
  assert.throws(() => parseFredHistory('observation_date,NASDAQCOM\n2001-02-02,54.89', 'NASDAQ100'));
});
function sample() {
  return { chart:{ result:[{meta:{symbol:'^GSPC',instrumentType:'INDEX',dataGranularity:'1d',regularMarketPrice:105,regularMarketTime:Date.parse('2026-12-01T16:00:00Z')/1000,chartPreviousClose:70,currentTradingPeriod:{regular:{start:Date.parse('2026-12-01T14:30:00Z')/1000,end:Date.parse('2026-12-01T21:00:00Z')/1000}}},timestamp:['2026-11-27T14:30:00Z','2026-11-30T14:30:00Z','2026-12-01T14:30:00Z'].map(d=>Date.parse(d)/1000),indicators:{quote:[{close:[98,100,105],open:[97,99,102]}]}}]}};
}
test('daily history excludes the ongoing US session and refuses silently aggregated max-range bars', () => {
  const body = sample(); const now = Date.parse('2026-12-01T16:00:00Z');
  const rows = parseYahooHistory(body, 'SPX', now);
  assert.deepEqual(rows.map(row=>row.date), ['2026-11-27','2026-11-30']);
  assert.equal(parseYahooHistory(body,'SPX',Date.parse('2026-12-01T21:31:00Z')).length,3);
  body.chart.result[0].meta.dataGranularity='3mo'; assert.throws(()=>parseYahooHistory(body,'SPX',now));
  assert.equal(newYorkDate(Date.parse('2026-12-02T01:00:00Z')),'2026-12-01');
});
test('latest quote uses source timestamp and preceding daily close, never range-start close', () => {
  const quote = parseYahooQuote(sample(),'SPX',Date.parse('2026-12-01T16:01:00Z'));
  assert.equal(quote.previousClose,100); assert.ok(quote.changePct !== null && Math.abs(quote.changePct-5)<1e-10);
  assert.equal(quote.asOf,'2026-12-01T16:00:00.000Z'); assert.equal(quote.marketState,'regular');
  assert.equal(quote.delayMinutes,null); assert.match(quote.delayLabel,/未核实/);
  assert.throws(()=>parseYahooQuote(sample(),'NDX',Date.parse('2026-12-01T16:01:00Z')));
});
test('an older public quote cannot overwrite a newer official daily close', () => {
  const quote = parseYahooQuote(sample(),'SPX',Date.parse('2026-12-01T16:01:00Z'));
  const daily = {...quote, value:106, asOf:'2026-12-02'};
  assert.equal(selectLatestQuote(quote,daily),daily);
  assert.equal(selectLatestQuote(quote,{...daily,asOf:'2026-11-30'}),quote);
  assert.equal(selectLatestQuote(quote,{...daily,asOf:'2026-12-01'})?.value,106);
});
