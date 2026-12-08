import test from 'node:test';
import assert from 'node:assert/strict';
// Native Node type stripping runs the TypeScript source directly.
// @ts-expect-error TypeScript disallows .ts extension in ordinary build imports.
import { DATA_FUNDS, pairPriceNavRows } from '../lib/market-data.ts';

test('decision NAV always precedes price date, including holidays and latest price without same-day NAV', () => {
  const prices = [
    { date: '2026-11-27', price: 2.1, turnover: 120_000_000 },
    { date: '2026-11-30', price: 2.12 },
    { date: '2026-12-01', price: 2.15 },
  ];
  const navs = [
    { date: '2026-11-26', nav: 1.8 },
    { date: '2026-11-27', nav: 1.81 },
    { date: '2026-11-30', nav: 1.82 },
  ];
  const decision = pairPriceNavRows('513100', prices, navs, 'previous_available_nav');
  assert.deepEqual(decision.map(row => row.navDate), ['2026-11-26', '2026-11-27', '2026-11-30']);
  assert.ok(decision.every(row => row.navDate < row.date));
  assert.equal(decision[0].turnover, 120_000_000);
  assert.equal(decision[1].turnover, undefined);
  assert.equal(decision[2].nav, 1.82);
  const sameDay = pairPriceNavRows('513100', prices, navs, 'same_day_close_nav');
  assert.equal(sameDay.length, 2);
  assert.ok(sameDay.every(row => row.navDate === row.date));
});

test('pairing drops malformed, missing, and nonpositive observations without inventing an earlier NAV', () => {
  const result = pairPriceNavRows('159501', [
    { date: '2026-11-25', price: 2 },
    { date: '2026-11-26', price: -1 },
    { date: '2026-11-27', price: 2.1 },
    { date: '2026-02-30', price: 2.2 },
  ], [
    { date: '2026-11-25', nav: 1.8 },
    { date: '2026-11-26', nav: 0 },
    { date: '2026-11-27', nav: 1.9 },
    { date: '2026-02-30', nav: 1.5 },
  ], 'previous_available_nav');
  assert.deepEqual(result.map(row => [row.date, row.navDate, row.nav]), [['2026-11-27', '2026-11-25', 1.8]]);
});

test('universe contains the twelve reference Nasdaq funds and preserves four S&P funds', () => {
  assert.equal(DATA_FUNDS.filter(fund => fund.market === 'nasdaq').length, 12);
  assert.equal(DATA_FUNDS.filter(fund => fund.market === 'sp500').length, 4);
  assert.equal(new Set(DATA_FUNDS.map(fund => fund.code)).size, 16);
  for (const code of ['159501', '159513', '159696', '513870']) assert.ok(DATA_FUNDS.some(fund => fund.code === code));
});
