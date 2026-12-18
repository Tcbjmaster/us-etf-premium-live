#!/usr/bin/env node
/**
 * GitHub Pages collector. Node 24+, no npm packages, no browser credentials.
 * A successful request is not a new market observation: source dates are kept.
 * Quotes run each invocation; expensive histories/valuations run once per day.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DATA_FUNDS, getMarket, getHistory, getDecisionHistory } from '../../server/market-data.mjs';
import { INDEX_DEFINITIONS, getVolatility, getVolatilityQuotes, newYorkDate } from '../../server/volatility-data.mjs';
import { getSpValuation } from '../../server/valuation-sp.mjs';
import { getNdxValuation } from '../../server/valuation-ndx.mjs';
import { getValuationSummary } from '../../server/valuation-summary.mjs';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DESTINATIONS = ['data', 'public/data', 'source/public/data'];
const isoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const unique = values => [...new Set(values.filter(Boolean))];
const errorText = error => String(error?.message ?? error).slice(0, 400);
const dateMax = values => values.filter(Boolean).sort().at(-1) ?? null;
const dateMin = values => values.filter(Boolean).sort()[0] ?? null;
const shanghaiDay = now => new Date(Date.parse(now) + 8 * 3600000).toISOString().slice(0, 10);
const validInstant = (value, now) => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  Date.parse(value) <= Date.parse(now) + 300000;
const validDay = (value, now) => isoDate(value) && value <= now.slice(0, 10);
const noRegression = (value, previous) => !previous || Date.parse(value) >= Date.parse(previous);
const mergeRows = (previous, incoming, key = row => row.date) =>
  [...new Map([...previous, ...incoming].map(row => [key(row), row])).values()]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.code ?? '').localeCompare(b.code ?? ''));

export function dailyIsDue(previous, now) {
  if (!previous?.lastDailyAttemptAt) return true;
  const time = Date.parse(now);
  const slot = Date.parse(`${shanghaiDay(now)}T09:30:00+08:00`);
  if (time < slot) return false;
  const success = Date.parse(previous.lastDailySuccessAt ?? '');
  const attempt = Date.parse(previous.lastDailyAttemptAt);
  // A first deployment may collect before the US close. Only success after
  // today's 09:30 Shanghai slot satisfies today's normal daily collection.
  if (Number.isFinite(success) && success >= slot) return false;
  // Cool down failed attempts only: an early successful deployment must not
  // delay the post-close collection, even if it ran less than six hours ago.
  const attemptFailed = !Number.isFinite(success) || success < attempt;
  if (attemptFailed && time - attempt < 6 * 3600000) return false;
  return true;
}

/** Share identical public GETs; stop retrying an origin after an access denial. */
export function installFetchGuard() {
  const original = globalThis.fetch;
  const responses = new Map();
  const deniedOrigins = new Set();
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = init?.method ?? input?.method ?? 'GET';
    if (method !== 'GET') throw new Error('Collector only permits public GET requests');
    if (deniedOrigins.has(url.origin)) throw new Error(`${url.hostname}: 本次采集中已返回访问拒绝，不再重试`);
    let pending = responses.get(url.href);
    if (!pending) {
      pending = original(input, init).then(async response => {
        if (response.status === 401 || response.status === 403) deniedOrigins.add(url.origin);
        // Consume once while the provider's timeout is active, then clone locally.
        return new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers });
      });
      responses.set(url.href, pending);
    }
    return (await pending).clone();
  };
  return () => { globalThis.fetch = original; };
}

export function mergeMarket(previous, incoming, now) {
  if (!Array.isArray(incoming?.quotes)) throw new Error('ETF 行情响应格式无效');
  const oldByCode = new Map((previous?.quotes ?? []).map(row => [row.code, row]));
  const newByCode = new Map(incoming.quotes.map(row => [row.code, row]));
  const errors = [...(incoming.errors ?? [])];
  const fetchedAtByCode = { ...(previous?.fetchedAtByCode ?? {}) };
  let accepted = 0;
  const quotes = DATA_FUNDS.flatMap(fund => {
    const old = oldByCode.get(fund.code);
    const item = newByCode.get(fund.code);
    const quoteOK = positive(item?.price) && validInstant(item.quoteTime, now) && noRegression(item.quoteTime, old?.quoteTime);
    const navOK = positive(item?.nav) && validDay(item.navDate, now) && (!old?.navDate || item.navDate >= old.navDate);
    if (!quoteOK) errors.push(`${fund.code} 报价未取得有效更新，保留原始行情日期。`);
    if (!navOK) errors.push(`${fund.code} 净值未取得有效更新，保留原始净值日期。`);
    if (!quoteOK && !old) return [];
    const chosen = quoteOK ? item : old;
    const nav = navOK ? item.nav : old?.nav ?? null;
    const navDate = navOK ? item.navDate : old?.navDate ?? null;
    const iopv = positive(chosen.iopv) ? chosen.iopv : null;
    const denominator = iopv ?? nav;
    if (quoteOK || navOK) accepted++;
    fetchedAtByCode[fund.code] = quoteOK ? now : previous?.fetchedAtByCode?.[fund.code] ?? previous?.fetchedAt ?? null;
    return [{ ...chosen, nav, navDate, iopv,
      premium: positive(chosen.price) && positive(denominator) ? (chosen.price / denominator - 1) * 100 : null,
      basis: iopv !== null ? 'iopv' : positive(nav) ? 'last_nav' : null,
      quoteRetained: !quoteOK, navRetained: !navOK,
    }];
  });
  if (!accepted) return { value: previous, accepted: 0, errors: unique(errors) };
  return { value: { ...incoming, quotes, fetchedAt: now, fetchedAtByCode, errors: unique(errors), stale: errors.length > 0 }, accepted, errors: unique(errors) };
}

export function mergeHistory(previous, incoming, now, market, decision = false) {
  const expectedBasis = decision ? 'previous_available_nav' : 'same_day_close_nav';
  if (!Array.isArray(incoming?.rows) || incoming.basis !== expectedBasis) throw new Error('ETF 历史数据口径无效');
  const expected = DATA_FUNDS.filter(item => item.market === market).map(item => item.code);
  const errors = [...(incoming.errors ?? [])];
  const fetchedAtByCode = { ...(previous?.fetchedAtByCode ?? {}) };
  const coverage = {};
  let accepted = 0;
  const rows = expected.flatMap(code => {
    const prior = (previous?.rows ?? []).filter(row => row.code === code);
    const fresh = incoming.rows.filter(row => row.code === code && validDay(row.date, now) && positive(row.price) &&
      positive(row.nav) && validDay(row.navDate, now) && (decision ? row.navDate < row.date : row.navDate === row.date));
    const usable = fresh.length && (!prior.length || dateMax(fresh.map(p => p.date)) >= dateMax(prior.map(p => p.date)));
    const selected = usable ? mergeRows(prior, fresh) : prior;
    if (usable) { accepted++; fetchedAtByCode[code] = now; }
    else {
      errors.push(`${code} 历史本轮未更新，保留原始观测日期。`);
      fetchedAtByCode[code] ??= previous?.fetchedAt ?? null;
    }
    if (selected.length) coverage[code] = { start: selected[0].date, end: selected.at(-1).date, count: selected.length };
    return selected;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  if (!accepted) return { value: previous, accepted, errors: unique(errors) };
  return { value: { ...incoming, rows, coverage, fetchedAtByCode, fetchedAt: dateMin(Object.values(fetchedAtByCode)) ?? now,
    attemptedAt: now, partial: accepted < expected.length, stale: errors.length > 0, errors: unique(errors) }, accepted, errors: unique(errors) };
}

function quoteDay(quote) {
  return isoDate(quote.asOf) ? quote.asOf : newYorkDate(Date.parse(quote.asOf));
}
function chooseQuote(previous, incoming, now) {
  if (!positive(incoming?.value) || !validInstant(incoming.asOf, now)) return { quote: previous, accepted: false };
  if (!previous || !validInstant(previous.asOf, now)) return { quote: incoming, accepted: true };
  const newDay = quoteDay(incoming), oldDay = quoteDay(previous);
  if (newDay < oldDay || (newDay === oldDay && isoDate(previous.asOf) && !isoDate(incoming.asOf))) return { quote: previous, accepted: false };
  if (newDay === oldDay && !isoDate(incoming.asOf) && !noRegression(incoming.asOf, previous.asOf)) return { quote: previous, accepted: false };
  return { quote: incoming, accepted: true };
}

export function mergeVolatility(previous, incoming, now, daily = false) {
  if (daily ? !Array.isArray(incoming?.series) : !Array.isArray(incoming?.quotes)) throw new Error('指数响应格式无效');
  const errors = [...(incoming.errors ?? [])];
  let accepted = 0;
  let historyAccepted = 0;
  const series = INDEX_DEFINITIONS.map(definition => {
    const old = previous?.series?.find(item => item.symbol === definition.symbol);
    const next = incoming.series?.find(item => item.symbol === definition.symbol);
    const rawQuote = daily ? next?.quote : incoming.quotes.find(item => item.symbol === definition.symbol);
    const picked = chooseQuote(old?.quote ?? null, rawQuote, now);
    if (picked.accepted) accepted++;
    else errors.push(`${definition.symbol} 报价本轮未更新，保留原始日期。`);
    let history = old?.history ?? [], historyFetchedAt = old?.historyFetchedAt;
    let historyOK = false;
    if (daily) {
      const fresh = (next?.history ?? []).filter(row => validDay(row.date, now) && positive(row.close));
      historyOK = fresh.length >= 1000 && (!history.length || dateMax(fresh.map(p => p.date)) >= history.at(-1).date);
      if (historyOK) { history = mergeRows(history, fresh); historyFetchedAt = now; accepted++; historyAccepted++; }
      else errors.push(`${definition.symbol} 日线本轮未更新，保留完整历史。`);
    }
    return { ...(old ?? { symbol: definition.symbol, name: definition.name, kind: definition.kind, sources: [], warnings: [] }),
      ...(historyOK ? { sources: next.sources, warnings: next.warnings } : {}),
      history, historyFetchedAt, quote: picked.quote,
      quoteFetchedAt: picked.accepted ? now : old?.quoteFetchedAt ?? previous?.fetchedAt ?? null,
      quoteRetained: !picked.accepted,
      coverage: { start: history[0]?.date ?? null, end: history.at(-1)?.date ?? null, count: history.length },
    };
  });
  if (!accepted) return { value: previous, accepted, errors: unique(errors) };
  return { value: { series, fetchedAt: historyAccepted ? now : previous?.fetchedAt ?? null,
    quoteFetchedAt: now, attemptedAt: now, errors: unique(errors), stale: errors.length > 0 }, accepted, errors: unique(errors) };
}

export function mergeValuation(previous, incoming, now, symbol) {
  if (incoming?.symbol !== symbol) throw new Error('市盈率指数标识无效');
  // General methodology notes are not collection failures. Invalid/missing
  // tracks below determine the outcome independently of explanatory warnings.
  const errors = [];
  const value = { ...incoming };
  let accepted = 0;
  for (const key of ['trailing', 'dailyTrailing', 'forward']) {
    const old = previous?.[key], next = incoming[key];
    const fresh = (next?.history ?? []).filter(row => validDay(row.date, now) && positive(row.value));
    // Never combine a changed methodology with a prior series.
    if (!fresh.length || (old && old.id !== next.id) || (old?.history?.length && dateMax(fresh.map(p => p.date)) < old.history.at(-1).date)) {
      if (old) value[key] = old;
      else delete value[key];
      errors.push(`${symbol} ${key} 本轮未更新或口径改变，保留原始观测。`);
      continue;
    }
    accepted++;
    value[key] = { ...next, history: mergeRows(old?.history ?? [], fresh), fetchedAt: now };
    if (old?.reference && (!next.reference || next.reference.date < old.reference.date)) value[key].reference = old.reference;
  }
  if (!accepted) return { value: previous, accepted, errors: unique(errors) };
  return { value: { ...value, fetchedAt: now, stale: errors.length > 0,
    warnings: unique([...(incoming.warnings ?? []), ...errors]) }, accepted, errors: unique(errors) };
}

export function sourceDatesFor(name, value) {
  const dates = {};
  const add = (key, date) => { if (typeof date === 'string') dates[key] = date; };
  if (name === 'market') for (const row of value?.quotes ?? []) { add(`${row.code}:quote`, row.quoteTime); add(`${row.code}:nav`, row.navDate); }
  else if (name === 'volatility') for (const row of value?.series ?? []) { add(`${row.symbol}:quote`, row.quote?.asOf); add(`${row.symbol}:history`, row.coverage?.end); }
  else if (name.startsWith('history-') || name.startsWith('decision-history-')) for (const [code, row] of Object.entries(value?.coverage ?? {})) add(code, row.end);
  else if (name === 'valuation-summary') for (const [symbol, row] of Object.entries(value ?? {})) { add(`${symbol}:terminal`, row.forward?.latest?.date); add(`${symbol}:dailyReference`, row.forward?.reference?.date); }
  else for (const key of ['trailing', 'dailyTrailing', 'forward']) add(key, value?.[key]?.history?.at(-1)?.date);
  return dates;
}

async function readJson(root, name) {
  try { return JSON.parse(await readFile(resolve(root, 'data', `${name}.json`), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function writeCopies(root, name, value) {
  const bytes = JSON.stringify(value) + '\n';
  for (const folder of DESTINATIONS) {
    const directory = resolve(root, folder);
    await mkdir(directory, { recursive: true });
    const path = resolve(directory, `${name}.json`);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, bytes, { flag: 'wx' }); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
  }
}

export async function collectPagesData({ root = DEFAULT_ROOT, mode = 'auto', now = new Date().toISOString(), providers = {}, guardFetch = true } = {}) {
  if (!['auto', 'quotes', 'daily'].includes(mode)) throw new Error('mode must be auto, quotes, or daily');
  const previousStatus = await readJson(root, 'update-status');
  const daily = mode === 'daily' || (mode === 'auto' && dailyIsDue(previousStatus, now));
  const status = { schemaVersion: 1, mode: 'scheduled-snapshot', expectedQuoteIntervalMinutes: 15,
    lastAttemptAt: now, lastFinishedAt: null, lastSuccessAt: previousStatus?.lastSuccessAt ?? null,
    lastDailyAttemptAt: daily ? now : previousStatus?.lastDailyAttemptAt ?? null,
    lastDailySuccessAt: previousStatus?.lastDailySuccessAt ?? null,
    runUrl: process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
    datasets: { ...(previousStatus?.datasets ?? {}) } };
  const get = { getMarket, getHistory, getDecisionHistory, getVolatility, getVolatilityQuotes, getSpValuation, getNdxValuation, getValuationSummary, ...providers };
  const attempted = [];
  const restoreFetch = guardFetch ? installFetchGuard() : () => {};
  const update = async (name, label, refresh, merge) => {
    const previous = await readJson(root, name);
    let result;
    try { result = merge(await refresh(), previous); }
    catch (error) { result = { value: previous, accepted: 0, errors: [errorText(error)] }; }
    if (result.accepted > 0) await writeCopies(root, name, result.value);
    const sourceDates = sourceDatesFor(name, result.value);
    const outcome = result.accepted > 0 ? result.errors.length ? 'partial' : 'ok' : 'failed';
    status.datasets[name] = { label, outcome, lastAttemptAt: now,
      lastSuccessAt: result.accepted > 0 ? now : previousStatus?.datasets?.[name]?.lastSuccessAt ?? null,
      latestObservationAt: dateMax(Object.values(sourceDates)), sourceDates, errors: result.errors };
    attempted.push(name);
    return outcome;
  };
  try {
    await update('market', 'ETF 报价与净值', () => get.getMarket(), (incoming, previous) => mergeMarket(previous, incoming, now));
    await update('volatility', 'VIX / VXN / 标普500 / 纳指100', () => daily ? get.getVolatility() : get.getVolatilityQuotes(), (incoming, previous) => mergeVolatility(previous, incoming, now, daily));
    if (daily) {
      for (const [market, label] of [['nasdaq', '纳指 ETF'], ['sp500', '标普 ETF']]) {
        await update(`history-${market}`, `${label} 溢价历史`, () => get.getHistory(market, 800), (incoming, previous) => mergeHistory(previous, incoming, now, market));
        await update(`decision-history-${market}`, `${label} 换仓历史`, () => get.getDecisionHistory(market, 800), (incoming, previous) => mergeHistory(previous, incoming, now, market, true));
      }
      await update('valuation-sp', '标普500 日度与月度市盈率', () => get.getSpValuation(), (incoming, previous) => mergeValuation(previous, incoming, now, 'SPX'));
      await update('valuation-ndx', '纳指100 日度与月度市盈率', () => get.getNdxValuation(), (incoming, previous) => mergeValuation(previous, incoming, now, 'NDX'));
      await update('valuation-summary', '远期市盈率历史统计', async () => {
        const result = {};
        const errors = [];
        for (const symbol of ['SPX', 'NDX']) {
          try { result[symbol] = await get.getValuationSummary(symbol); }
          catch (error) { errors.push(`${symbol}: ${errorText(error)}`); }
        }
        return { result, errors };
      }, ({ result, errors }, previous) => {
        const value = { ...(previous ?? {}) };
        let accepted = 0;
        for (const [symbol, item] of Object.entries(result)) {
          if (item.symbol !== symbol || !validDay(item.forward?.latest?.date, now) || !Array.isArray(item.forward?.windows) || !item.forward.windows.length) {
            errors.push(`${symbol} 历史估值统计格式无效。`); continue;
          }
          if (previous?.[symbol]?.forward?.latest?.date > item.forward.latest.date) {
            errors.push(`${symbol} 历史估值统计日期倒退，保留原始统计。`); continue;
          }
          // The provider returns derived windows only. Never archive terminal raw observations.
          value[symbol] = { symbol, fetchedAt: item.fetchedAt, forward: {
            basis: item.forward.basis, source: item.forward.source, latest: item.forward.latest,
            windows: item.forward.windows, ...(item.forward.reference ? { reference: item.forward.reference } : {}),
          } };
          accepted++;
        }
        return { value, accepted, errors: unique(errors) };
      });
      if (attempted.every(name => status.datasets[name].outcome === 'ok')) status.lastDailySuccessAt = now;
    }
    if (attempted.some(name => status.datasets[name].outcome !== 'failed')) status.lastSuccessAt = now;
    status.lastFinishedAt = new Date().toISOString();
    await writeCopies(root, 'update-status', status);
    return { daily, attempted, status };
  } finally { restoreFetch(); }
}

async function main() {
  let root = DEFAULT_ROOT, mode = 'auto';
  for (const arg of process.argv.slice(2)) {
    if (arg === '--full') mode = 'daily';
    else if (arg.startsWith('--mode=')) mode = arg.slice(7);
    else if (arg.startsWith('--root=')) root = resolve(arg.slice(7));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const { daily, attempted, status } = await collectPagesData({ root, mode });
  console.log(JSON.stringify({ daily, lastAttemptAt: status.lastAttemptAt, lastFinishedAt: status.lastFinishedAt,
    datasets: Object.fromEntries(attempted.map(name => [name, status.datasets[name]])) }, null, 2));
  // Source failures are recorded and deployed, not discarded by a failed job.
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(errorText(error)); process.exitCode = 1; });
}
