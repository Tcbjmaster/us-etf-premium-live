/** Public market data. All calculations preserve each provider's data dates. */
export type MarketGroup = 'nasdaq' | 'sp500';
export const DATA_FUNDS = [
  { code: '513100', name: '国泰纳指 ETF', market: 'nasdaq', exchange: 'sh' },
  { code: '159941', name: '广发纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '513300', name: '华夏纳指 ETF', market: 'nasdaq', exchange: 'sh' },
  { code: '159632', name: '华安纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '513110', name: '华泰柏瑞纳指 ETF', market: 'nasdaq', exchange: 'sh' },
  { code: '159660', name: '汇添富纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '159659', name: '招商纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '513390', name: '博时纳指 ETF', market: 'nasdaq', exchange: 'sh' },
  { code: '159501', name: '嘉实纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '159513', name: '大成纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '159696', name: '易方达纳指 ETF', market: 'nasdaq', exchange: 'sz' },
  { code: '513870', name: '富国纳指 ETF', market: 'nasdaq', exchange: 'sh' },
  { code: '513500', name: '博时标普 500 ETF', market: 'sp500', exchange: 'sh' },
  { code: '513650', name: '南方标普 500 ETF', market: 'sp500', exchange: 'sh' },
  { code: '159612', name: '国泰标普 500 ETF', market: 'sp500', exchange: 'sz' },
  { code: '159655', name: '华夏标普 500 ETF', market: 'sp500', exchange: 'sz' },
] as const;

type Fund = typeof DATA_FUNDS[number];
type Source = { name: string; url: string };
type NavRow = { date: string; nav: number };
type PriceRow = { date: string; price: number; turnover?: number };
export type HistoryBasis = 'same_day_close_nav' | 'previous_available_nav';
export type HistoryRow = { date: string; code: string; price: number; nav: number; navDate: string; turnover?: number };
export type Quote = {
  code: string; name: string; price: number | null; previousClose: number | null;
  changePct: number | null; quoteTime: string | null; nav: number | null;
  navDate: string | null; iopv: number | null; iopvTime: string | null;
  premium: number | null; basis: 'iopv' | 'last_nav' | null; turnover: number | null;
};
export type MarketResult = {
  quotes: Quote[]; fetchedAt: string; source: Source[]; errors: string[]; stale?: boolean;
};
export type HistoryResult = {
  rows: HistoryRow[];
  fetchedAt: string; source: Source[]; errors: string[];
  coverage: Record<string, { start: string; end: string; count: number }>;
  basis: HistoryBasis; stale?: boolean; partial?: boolean;
  fetchedAtByCode?: Record<string, string>; attemptedAt?: string;
};

const QUOTE_SOURCE: Source = { name: '腾讯财经公开行情', url: 'https://qt.gtimg.cn/' };
const NAV_SOURCE: Source = { name: '天天基金披露净值', url: 'https://fundf10.eastmoney.com/' };
const PRICE_SOURCE: Source = { name: '东方财富不复权日线', url: 'https://quote.eastmoney.com/' };
const QQ_PRICE_SOURCE: Source = { name: '腾讯财经不复权日线', url: 'https://gu.qq.com/' };
const NAV_TTL = 3_600_000;
const HISTORY_TTL = 3_600_000;
const PARTIAL_HISTORY_TTL = 60_000;
const MARKET_TTL = 60_000;
// Only resolved plain data may outlive a Workers request. Never store an active
// fetch, Promise, timer, or semaphore waiter in isolate-global state.
const navCache = new Map<string, { time: number; rows: NavRow[] }>();
const priceCache = new Map<string, { time: number; requestedDays: number; rows: PriceRow[] }>();
const historyCache = new Map<string, { time: number; result: HistoryResult }>();
// A partial refresh never replaces the last complete successful response.
const partialHistoryCache = new Map<string, { time: number; result: HistoryResult }>();
let quoteCache: { time: number; result: MarketResult } | undefined;

/** All workers and their pending I/O belong to this invocation's request. */
async function mapLimit<T, R>(items: readonly T[], concurrency: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
async function publicFetch(url: string, referer?: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0', ...(referer ? { Referer: referer } : {}) },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Consume the body while this request's own timeout is active.
    const bytes = await response.arrayBuffer();
    return new Response(bytes, { status: response.status, headers: response.headers });
  } finally {
    clearTimeout(timer);
  }
}
const num = (value: unknown): number | null => {
  if (value === '' || value === null || value === undefined || value === '-') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const positive = (value: unknown): number | null => {
  const n = num(value);
  return n !== null && n > 0 ? n : null;
};
const dateValid = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
};
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Tencent time is Shanghai exchange time, never the time of our fetch. */
export function parseQuoteTime(raw: string | undefined): string | null {
  if (!raw || !/^\d{14}$/.test(raw)) return null;
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}+08:00`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

export function parseTencentQuotes(text: string): Map<string, Quote> {
  const quotes = new Map<string, Quote>();
  for (const match of text.matchAll(/v_(?:sh|sz)(\d{6})="([^"]*)"/g)) {
    const f = DATA_FUNDS.find(fund => fund.code === match[1]);
    if (!f) continue;
    const p = match[2].split('~');
    if (p[2] !== f.code) continue;
    const price = positive(p[3]);
    const previousClose = positive(p[4]);
    const candidateIopv = positive(p[78]);
    const providerPremium = num(p[77]);
    const calculated = price !== null && candidateIopv !== null ? (price / candidateIopv - 1) * 100 : null;
    // The positional feed is undocumented. Reject a shifted or inconsistent IOPV field.
    const iopv = calculated !== null && providerPremium !== null && Math.abs(calculated - providerPremium) <= 0.08
      ? candidateIopv : null;
    const turnover = num(p[37]); // provider unit: RMB ten-thousand
    quotes.set(f.code, {
      code: f.code, name: f.name, price, previousClose,
      changePct: num(p[32]) ?? (price !== null && previousClose !== null ? (price / previousClose - 1) * 100 : null),
      quoteTime: parseQuoteTime(p[30]),
      nav: null, navDate: null,
      iopv,
      // The feed does not expose an independently timestamped IOPV observation.
      iopvTime: null,
      premium: iopv !== null && price !== null ? (price / iopv - 1) * 100 : null,
      basis: iopv !== null && price !== null ? 'iopv' : null,
      turnover: turnover !== null && turnover >= 0 ? turnover * 10_000 : null,
    });
  }
  return quotes;
}

async function fetchNavPage(code: string, page: number, pageSize: number): Promise<{ rows: NavRow[]; total: number; rawCount: number }> {
  const url = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=${page}&pageSize=${pageSize}`;
  const response = await publicFetch(url, 'https://fundf10.eastmoney.com/');
  const data = await response.json() as {
    ErrCode?: number; TotalCount?: number;
    Data?: { LSJZList?: { FSRQ?: string; DWJZ?: string }[] };
  };
  if (data.ErrCode !== 0 || !Array.isArray(data.Data?.LSJZList)) throw new Error('净值源响应无效');
  const raw = data.Data.LSJZList;
  const rows: NavRow[] = [];
  for (const row of raw) {
    const nav = positive(row.DWJZ);
    if (dateValid(row.FSRQ) && nav !== null) rows.push({ date: row.FSRQ, nav });
  }
  return { rows, total: data.TotalCount ?? 0, rawCount: raw.length };
}

export function parseNavTrend(text: string): NavRow[] {
  // Read only the provider's JSON array; never evaluate third-party JavaScript.
  const match = text.match(/\bvar\s+Data_netWorthTrend\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!match) throw new Error('历史净值数组缺失');
  const data: unknown = JSON.parse(match[1]);
  if (!Array.isArray(data)) throw new Error('历史净值格式无效');
  const rows: NavRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const value = item as { x?: unknown; y?: unknown };
    const timestamp = num(value.x);
    const nav = positive(value.y);
    // Source dates are midnight in Asia/Shanghai; UTC formatting alone loses one day.
    if (timestamp === null || nav === null || timestamp < 0 || timestamp > 4_102_444_800_000) continue;
    const date = new Date(timestamp + 8 * 3_600_000).toISOString().slice(0, 10);
    if (dateValid(date)) rows.push({ date, nav });
  }
  return rows;
}

async function getNav(code: string, count: number): Promise<NavRow[]> {
  const cached = navCache.get(code);
  if (cached && Date.now() - cached.time < NAV_TTL && cached.rows.length >= count) return cached.rows;
  let rows: NavRow[] = [];
  if (count > 2) {
    const response = await publicFetch(`https://fund.eastmoney.com/pingzhongdata/${code}.js`, 'https://fund.eastmoney.com/');
    rows = parseNavTrend(await response.text()).slice(-(count + 50));
  } else {
    const first = await fetchNavPage(code, 1, 2);
    rows = [...first.rows];
    if (!rows.length) {
      // This alternate public fund page contains the same dated unit NAV observations.
      const response = await publicFetch(`https://fund.eastmoney.com/pingzhongdata/${code}.js`, 'https://fund.eastmoney.com/');
      rows = parseNavTrend(await response.text()).slice(-2);
    }
  }
  const unique = [...new Map(rows.map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
  if (!unique.length) throw new Error('净值源无可用观测');
  const prior = navCache.get(code);
  // A tiny latest-NAV fetch must not discard the larger completed history cache.
  const merged = [...new Map([...(prior?.rows ?? []), ...unique].map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
  navCache.set(code, { time: Date.now(), rows: merged });
  return merged;
}

async function loadMarket(): Promise<MarketResult> {
  const errors: string[] = [];
  let quoteMap = new Map<string, Quote>();
  try {
    const symbols = DATA_FUNDS.map(f => `${f.exchange}${f.code}`).join(',');
    const response = await publicFetch(`https://qt.gtimg.cn/q=${symbols}`, 'https://gu.qq.com/');
    const text = new TextDecoder('gbk').decode(await response.arrayBuffer());
    quoteMap = parseTencentQuotes(text);
    if (!quoteMap.size) throw new Error('行情源未返回有效基金报价');
  } catch (error) {
    errors.push(`腾讯行情：${message(error)}`);
  }

  const quotes = await mapLimit(DATA_FUNDS, 4, async fund => {
    const quote: Quote = quoteMap.get(fund.code) ?? {
      code: fund.code, name: fund.name, price: null, previousClose: null, changePct: null,
      quoteTime: null, nav: null, navDate: null, iopv: null, iopvTime: null,
      premium: null, basis: null, turnover: null,
    };
    if (!quoteMap.has(fund.code)) errors.push(`${fund.code}：暂无可用行情`);
    try {
      const navs = await getNav(fund.code, 2);
      const latest = navs[navs.length - 1];
      quote.nav = latest.nav;
      quote.navDate = latest.date;
    } catch (error) {
      errors.push(`${fund.code} 净值：${message(error)}`);
    }
    if (quote.premium === null && quote.price !== null && quote.nav !== null && quote.navDate !== null) {
      quote.premium = (quote.price / quote.nav - 1) * 100;
      quote.basis = 'last_nav';
    }
    return quote;
  });
  return { quotes, fetchedAt: new Date().toISOString(), source: [QUOTE_SOURCE, NAV_SOURCE], errors };
}

export async function getMarket(): Promise<MarketResult> {
  if (quoteCache && Date.now() - quoteCache.time < MARKET_TTL) return quoteCache.result;
  const result = await loadMarket();
  if (result.quotes.some(q => q.price !== null)) {
    quoteCache = { time: Date.now(), result };
    return result;
  }
  if (quoteCache) return { ...quoteCache.result, stale: true, errors: [...result.errors, '当前行情源不可用；保留上次成功采集结果，请查看原行情时间。'] };
  return result;
}

async function getPrices(fund: Fund, days: number): Promise<PriceRow[]> {
  const cached = priceCache.get(fund.code);
  if (cached && Date.now() - cached.time < HISTORY_TTL && cached.requestedDays >= days) return cached.rows;
  const secid = `${fund.exchange === 'sh' ? 1 : 0}.${fund.code}`;
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&klt=101&fqt=0&lmt=${Math.min(1000, days + 30)}&end=20500101&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61`;
  try {
    const response = await publicFetch(url, 'https://quote.eastmoney.com/');
    const data = await response.json() as { rc?: number; data?: { code?: string; klines?: string[] } };
    if (data.rc !== 0 || data.data?.code !== fund.code || !Array.isArray(data.data?.klines)) throw new Error('日线源响应无效');
    const rows: PriceRow[] = [];
    for (const line of data.data.klines) {
      const fields = line.split(',');
      const price = positive(fields[2]);
      const turnover = num(fields[6]); // f57: actual daily turnover in RMB, not share volume.
      if (dateValid(fields[0]) && price !== null) rows.push({ date: fields[0], price, ...(turnover !== null && turnover >= 0 ? { turnover } : {}) });
    }
    if (rows.length) {
      priceCache.set(fund.code, { time: Date.now(), requestedDays: days, rows });
      return rows;
    }
  } catch { /* Fall through to the independent public daily-price feed. */ }
  const symbol = `${fund.exchange}${fund.code}`;
  const fallback = await publicFetch(`https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,${Math.min(1000, days + 30)},`, 'https://gu.qq.com/');
  const data = await fallback.json() as { code?: number; data?: Record<string, { day?: string[][] }> };
  const raw = data.data?.[symbol]?.day;
  // Empty final param requests unadjusted `day`. Never substitute qfqday/hfqday.
  if (data.code !== 0 || !Array.isArray(raw)) throw new Error('日线来源均暂时不可用');
  const rows: PriceRow[] = [];
  for (const row of raw) {
    const price = positive(row[2]);
    if (dateValid(row[0]) && price !== null) rows.push({ date: row[0], price });
  }
  // Tencent's daily response exposes volume, not a reliably identified RMB
  // amount. Leave turnover absent instead of estimating it from close × volume.
  if (rows.length) priceCache.set(fund.code, { time: Date.now(), requestedDays: days, rows });
  return rows;
}

/**
 * Pair prices with dated valuation observations. "previous_available_nav" is
 * deliberately not named "known NAV": publication timestamps are unavailable.
 * It is a retrospective reference convention, never a claim of no-lookahead.
 */
export function pairPriceNavRows(code: string, prices: readonly PriceRow[], navs: readonly NavRow[], basis: HistoryBasis): HistoryRow[] {
  const validNavs = [...new Map(navs.filter(row => dateValid(row.date) && positive(row.nav) !== null).map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
  const navMap = new Map(validNavs.map(row => [row.date, row]));
  const validPrices = [...new Map(prices.filter(row => dateValid(row.date) && positive(row.price) !== null).map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
  const rows: HistoryRow[] = [];
  let before = -1;
  for (const price of validPrices) {
    while (before + 1 < validNavs.length && validNavs[before + 1].date < price.date) before++;
    const nav = basis === 'same_day_close_nav' ? navMap.get(price.date) : validNavs[before];
    if (!nav) continue;
    rows.push({
      date: price.date, code, price: price.price, nav: nav.nav, navDate: nav.date,
      ...(typeof price.turnover === 'number' && Number.isFinite(price.turnover) && price.turnover >= 0 ? { turnover: price.turnover } : {}),
    });
  }
  return rows;
}

async function loadHistory(market: MarketGroup, days: number, basis: HistoryBasis): Promise<HistoryResult> {
  const errors: string[] = [];
  const coverage: HistoryResult['coverage'] = {};
  // The expanded decision universe uses three funds at a time (six outbound
  // fetches maximum). Existing same-day collection retains its four-fetch cap.
  // Every pending request is still owned and awaited by this invocation.
  const concurrency = basis === 'previous_available_nav' ? 3 : 2;
  const arrays = await mapLimit(DATA_FUNDS.filter(f => f.market === market), concurrency, async fund => {
    try {
      // Wait for both operations even if one fails, so a rejected NAV request
      // cannot leave its sibling price fetch running outside this fund's slot.
      const [priceResult, navResult] = await Promise.allSettled([getPrices(fund, days), getNav(fund.code, days + 30)]);
      if (priceResult.status === 'rejected') throw priceResult.reason;
      if (navResult.status === 'rejected') throw navResult.reason;
      const rows = pairPriceNavRows(fund.code, priceResult.value, navResult.value, basis);
      const trimmed = rows.sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
      if (trimmed.length) coverage[fund.code] = { start: trimmed[0].date, end: trimmed[trimmed.length - 1].date, count: trimmed.length };
      else errors.push(`${fund.code}：暂无${basis === 'same_day_close_nav' ? '同日' : '前序'}价格与净值观测`);
      return trimmed;
    } catch (error) {
      errors.push(`${fund.code} 历史：${message(error)}`);
      return [];
    }
  });
  return {
    rows: arrays.flat().sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code)),
    fetchedAt: new Date().toISOString(), source: [PRICE_SOURCE, QQ_PRICE_SOURCE, NAV_SOURCE], errors, coverage,
    basis,
  };
}

async function cachedHistory(market: MarketGroup, days: number, basis: HistoryBasis): Promise<HistoryResult> {
  const boundedDays = Math.max(1, Math.min(800, Math.floor(days)));
  const key = `${market}:${boundedDays}:${basis}`;
  const cached = historyCache.get(key);
  const partialCached = partialHistoryCache.get(key);
  if (partialCached && Date.now() - partialCached.time < PARTIAL_HISTORY_TTL) return partialCached.result;
  if (cached && Date.now() - cached.time < HISTORY_TTL) return cached.result;
  const result = await loadHistory(market, boundedDays, basis);
    const expectedCodes = DATA_FUNDS.filter(fund => fund.market === market).map(fund => fund.code);
    const freshCodes = new Set(result.rows.map(row => row.code));
    const fetchedAtByCode: Record<string, string> = Object.fromEntries([...freshCodes].map(code => [code, result.fetchedAt]));
    result.fetchedAtByCode = fetchedAtByCode;
    if (expectedCodes.every(code => freshCodes.has(code))) {
      historyCache.set(key, { time: Date.now(), result });
      partialHistoryCache.delete(key);
      return result;
    }
    // Retain the most recent valid observations for each failed fund, including
    // funds successfully refreshed during an earlier partial attempt.
    const previous = partialCached?.result ?? cached?.result;
    const merged: HistoryResult = {
      ...result, rows: [...result.rows], coverage: { ...result.coverage },
      errors: [...result.errors], partial: true, fetchedAtByCode,
      attemptedAt: result.fetchedAt,
    };
    for (const code of expectedCodes) {
      if (freshCodes.has(code)) continue;
      const priorRows = previous?.rows.filter(row => row.code === code) ?? [];
      if (!priorRows.length) continue;
      merged.rows.push(...priorRows);
      const priorCoverage = previous?.coverage[code];
      if (priorCoverage) merged.coverage[code] = { ...priorCoverage };
      const priorFetchedAt = previous?.fetchedAtByCode?.[code] ?? previous!.fetchedAt;
      fetchedAtByCode[code] = priorFetchedAt;
      merged.stale = true;
      merged.errors.push(`${code}：更新失败，保留 ${priorFetchedAt} 采集的历史，观测截至 ${priorCoverage?.end ?? priorRows[priorRows.length - 1].date}。`);
    }
    merged.rows.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
    // For mixed-age responses the headline date conservatively reflects the
    // oldest retained source fetch, while attemptedAt records this refresh.
    const sourceDates = Object.values(fetchedAtByCode).sort();
    if (sourceDates.length) merged.fetchedAt = sourceDates[0];
    partialHistoryCache.set(key, { time: Date.now(), result: merged });
  return merged;
}

/** Historical close paired with the NAV of the same valuation date. */
export async function getHistory(market: MarketGroup, days: number): Promise<HistoryResult> {
  return cachedHistory(market, days, 'same_day_close_nav');
}

/** Reference decision convention: last NAV valuation strictly before each close. */
export async function getDecisionHistory(market: MarketGroup, days: number): Promise<HistoryResult> {
  return cachedHistory(market, days, 'previous_available_nav');
}
