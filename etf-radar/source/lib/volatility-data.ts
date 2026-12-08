/** Public index observations. Live snapshots never enter the completed daily history. */
export type VolatilitySymbol = 'VIX' | 'VXN' | 'SPX' | 'NDX';
export type DailyIndexBar = { date: string; close: number; open?: number };
export type IndexSource = { name: string; url: string };
export type IndexQuote = {
  symbol: VolatilitySymbol; value: number; previousClose: number | null; changePct: number | null;
  asOf: string; marketState: 'regular' | 'pre' | 'post' | 'closed' | 'unknown';
  delayMinutes: number | null; delayLabel: string; source: string; sourceUrl: string;
};
export type VolatilitySeries = {
  symbol: VolatilitySymbol; name: string; kind: 'volatility' | 'equity';
  history: DailyIndexBar[]; quote: IndexQuote | null;
  coverage: { start: string | null; end: string | null; count: number };
  sources: IndexSource[]; warnings: string[]; historyFetchedAt?: string;
};
export type VolatilityResponse = { series: VolatilitySeries[]; fetchedAt: string; attemptedAt?: string; errors: string[]; stale?: boolean };
export type VolatilityQuoteResponse = { quotes: IndexQuote[]; fetchedAt: string; errors: string[]; stale?: boolean };

export const INDEX_DEFINITIONS = [
  { symbol: 'VIX', yahoo: '^VIX', name: '标普恐慌指数 VIX', kind: 'volatility' },
  { symbol: 'VXN', yahoo: '^VXN', name: '纳指恐慌指数 VXN', kind: 'volatility' },
  { symbol: 'SPX', yahoo: '^GSPC', name: '标普 500 指数', kind: 'equity' },
  { symbol: 'NDX', yahoo: '^NDX', name: '纳斯达克 100 指数', kind: 'equity' },
] as const;
const SOURCES = {
  vix: { name: 'Cboe VIX 官方日线', url: 'https://www.cboe.com/tradable-products/vix/vix-historical-data/' },
  vxn: { name: 'Cboe VXN 官方日线', url: 'https://www.cboe.com/us/indices/dashboard/vxn/' },
  vxnFred: { name: 'FRED · Cboe VXN 日收盘', url: 'https://fred.stlouisfed.org/series/VXNCLS' },
  ndx: { name: 'FRED · Nasdaq-100 日收盘', url: 'https://fred.stlouisfed.org/series/NASDAQ100' },
  spx: { name: 'Yahoo Finance · S&P 500 价格指数日线', url: 'https://finance.yahoo.com/quote/%5EGSPC/history/' },
} satisfies Record<string, IndexSource>;
const historyUrls = {
  VIX: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',
  VXN: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VXN_History.csv',
  VXN_FRED: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=VXNCLS',
  NDX: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=NASDAQ100',
};
type HistoryValue = { history: DailyIndexBar[]; sources: IndexSource[]; warnings: string[]; fetchedAt: string };
// Workers isolates may retain resolved data, never a promise/fetch/timer from another request.
const historyCache = new Map<VolatilitySymbol, { time: number; value: HistoryValue }>();
let quoteCache: { time: number; value: VolatilityQuoteResponse } | undefined;
const HISTORY_TTL = 60 * 60 * 1000;
const QUOTE_TTL = 60_000;
const positive = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '' || raw === '.') return null;
  const n = Number(raw); return Number.isFinite(n) && n > 0 ? n : null;
};
const validDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
function uniqueSorted(rows: DailyIndexBar[]): DailyIndexBar[] {
  return [...new Map(rows.filter(row => validDate(row.date) && positive(row.close) !== null).map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
}
export function newYorkDate(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(timestamp));
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function parseCboeHistory(text: string): DailyIndexBar[] {
  const lines = text.trim().split(/\r?\n/); const header = lines.shift()?.replace(/^\uFEFF/, '').toUpperCase().split(',');
  if (!header || !header.includes('DATE') || !header.includes('CLOSE')) throw new Error('Cboe 日线列无效');
  return uniqueSorted(lines.flatMap(line => {
    const fields = line.split(','); const rawDate = fields[header.indexOf('DATE')]?.trim();
    const match = rawDate?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); const date = match ? `${match[3]}-${match[1]}-${match[2]}` : rawDate;
    const close = positive(fields[header.indexOf('CLOSE')]); const open = positive(fields[header.indexOf('OPEN')]);
    return date && validDate(date) && close !== null ? [{ date, close, ...(open === null ? {} : { open }) }] : [];
  }));
}
export function parseFredHistory(text: string, seriesId: string): DailyIndexBar[] {
  const lines = text.trim().split(/\r?\n/); const header = lines.shift()?.replace(/^\uFEFF/, '').split(',');
  if (!header || !['observation_date', 'DATE'].includes(header[0]) || header[1] !== seriesId) throw new Error('FRED 日线标识无效');
  return uniqueSorted(lines.flatMap(line => {
    const [date, raw] = line.split(','); const close = positive(raw);
    return validDate(date) && close !== null ? [{ date, close }] : [];
  }));
}
type YahooChart = { meta: Record<string, any>; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[]; open?: (number | null)[] }[] } };
function yahooResult(body: any, symbol: VolatilitySymbol): YahooChart {
  const result = body?.chart?.result?.[0]; const expected = INDEX_DEFINITIONS.find(i => i.symbol === symbol)!.yahoo;
  if (!result || result.meta?.symbol !== expected || result.meta?.instrumentType !== 'INDEX') throw new Error(`${symbol} 行情标识无效`);
  return result;
}
export function parseYahooHistory(body: unknown, symbol: VolatilitySymbol, now = Date.now()): DailyIndexBar[] {
  const result = yahooResult(body, symbol);
  if (result.meta.dataGranularity !== '1d') throw new Error(`${symbol} 数据不是逐日观测，拒绝自动聚合序列`);
  const fields = result.indicators?.quote?.[0]; const today = newYorkDate(now);
  const regular = result.meta.currentTradingPeriod?.regular;
  const todayFinalized = regular?.end && newYorkDate(regular.end * 1000) === today && now >= (regular.end + 30 * 60) * 1000;
  return uniqueSorted((result.timestamp ?? []).flatMap((timestamp, i) => {
    const date = newYorkDate(timestamp * 1000); const close = positive(fields?.close?.[i]); const open = positive(fields?.open?.[i]);
    if (date > today || (date === today && !todayFinalized) || close === null) return [];
    return [{ date, close, ...(open === null ? {} : { open }) }];
  }));
}
export function parseYahooQuote(body: unknown, symbol: VolatilitySymbol, now = Date.now()): IndexQuote {
  const result = yahooResult(body, symbol); const meta = result.meta;
  const value = positive(meta.regularMarketPrice); const seconds = positive(meta.regularMarketTime);
  if (value === null || seconds === null || seconds * 1000 > now + 300_000) throw new Error(`${symbol} 报价或来源时间无效`);
  const quoteDate = newYorkDate(seconds * 1000); const closes = result.indicators?.quote?.[0]?.close ?? [];
  const previousRows = (result.timestamp ?? []).flatMap((t, i) => {
    const close = positive(closes[i]); return newYorkDate(t * 1000) < quoteDate && close !== null ? [{ timestamp: t, close }] : [];
  }).sort((a, b) => a.timestamp - b.timestamp);
  // chartPreviousClose is the close before the requested *range*, not yesterday.
  const previousClose = positive(meta.previousClose) ?? previousRows.at(-1)?.close ?? null;
  const period = meta.currentTradingPeriod;
  const inPeriod = (part: any) => part && now >= part.start * 1000 && now < part.end * 1000;
  const marketState = quoteDate < newYorkDate(now) ? 'closed' : !period ? 'unknown' : inPeriod(period.regular) ? 'regular' : inPeriod(period.pre) ? 'pre' : inPeriod(period.post) ? 'post' : 'closed';
  const definition = INDEX_DEFINITIONS.find(i => i.symbol === symbol)!;
  return { symbol, value, previousClose, changePct: previousClose === null ? null : (value / previousClose - 1) * 100,
    asOf: new Date(seconds * 1000).toISOString(), marketState, delayMinutes: null,
    delayLabel: '公开行情 · 延迟未核实', source: 'Yahoo Finance 指数报价', sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(definition.yahoo)}/`,
  };
}
function dailyQuote(symbol: VolatilitySymbol, value: HistoryValue | undefined): IndexQuote | null {
  const last = value?.history.at(-1); const previous = value?.history.at(-2);
  return last && value ? { symbol, value: last.close, previousClose: previous?.close ?? null,
    changePct: previous ? (last.close / previous.close - 1) * 100 : null,
    asOf: last.date, marketState: 'closed', delayMinutes: null, delayLabel: '日收盘归档 · 非盘中报价',
    source: value.sources[0].name, sourceUrl: value.sources[0].url,
  } : null;
}
export function selectLatestQuote(quote: IndexQuote | null, daily: IndexQuote | null): IndexQuote | null {
  if (!quote) return daily; if (!daily) return quote;
  const quoteDate = /^\d{4}-\d{2}-\d{2}$/.test(quote.asOf) ? quote.asOf : newYorkDate(Date.parse(quote.asOf));
  // A completed close takes precedence over same-day or older snapshots.
  return quoteDate > daily.asOf ? quote : daily;
}
async function publicText(url: string): Promise<string> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json,text/csv,text/plain,*/*' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally { clearTimeout(timer); }
}
function yahooUrl(symbol: VolatilitySymbol, history: boolean): string {
  const ticker = INDEX_DEFINITIONS.find(i => i.symbol === symbol)!.yahoo;
  const parameters = history ? `period1=631152000&period2=${Math.floor(Date.now() / 1000)}&interval=1d` : 'range=5d&interval=1d';
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${parameters}`;
}
async function loadHistory(symbol: VolatilitySymbol): Promise<HistoryValue> {
  const cached = historyCache.get(symbol); if (cached && Date.now() - cached.time < HISTORY_TTL) return cached.value;
  let history: DailyIndexBar[], sources: IndexSource[], warnings: string[] = [];
  if (symbol === 'VIX') {
    history = parseCboeHistory(await publicText(historyUrls.VIX)); sources = [SOURCES.vix];
  } else if (symbol === 'VXN') {
    const results = await Promise.allSettled([publicText(historyUrls.VXN_FRED), publicText(historyUrls.VXN)]);
    const fred = results[0].status === 'fulfilled' ? parseFredHistory(results[0].value, 'VXNCLS') : [];
    const cboe = results[1].status === 'fulfilled' ? parseCboeHistory(results[1].value) : [];
    if (fred.length < 5000) throw new Error('VXN 较早历史暂不可用，保留原归档而不缩短历史');
    history = uniqueSorted([...fred, ...cboe]); sources = cboe.length ? [SOURCES.vxnFred, SOURCES.vxn] : [SOURCES.vxnFred];
    warnings = ['可核实的 VXN 日线自 2001-02-02 起，尚不足 30 年；2001–2009 年较早记录由 FRED 转载 Cboe。'];
    if (!cboe.length) warnings.push('Cboe 最新日线暂不可用，当前使用 FRED 的真实日期。');
  } else if (symbol === 'NDX') {
    history = parseFredHistory(await publicText(historyUrls.NDX), 'NASDAQ100'); sources = [SOURCES.ndx];
  } else {
    history = parseYahooHistory(JSON.parse(await publicText(yahooUrl(symbol, true))), symbol); sources = [SOURCES.spx];
  }
  const today = newYorkDate(Date.now()); history = history.filter(row => row.date <= today);
  if (history.length < 1000) throw new Error(`${symbol} 历史覆盖异常，未替换归档`);
  const value = { history, sources, warnings, fetchedAt: new Date().toISOString() };
  historyCache.set(symbol, { time: Date.now(), value }); return value;
}
export async function getVolatilityQuotes(): Promise<VolatilityQuoteResponse> {
  if (quoteCache && Date.now() - quoteCache.time < QUOTE_TTL) return quoteCache.value;
  const results = await Promise.allSettled(INDEX_DEFINITIONS.map(async item => parseYahooQuote(JSON.parse(await publicText(yahooUrl(item.symbol, false))), item.symbol)));
  const quotes: IndexQuote[] = []; const errors: string[] = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      const fallback = dailyQuote(INDEX_DEFINITIONS[i].symbol, historyCache.get(INDEX_DEFINITIONS[i].symbol)?.value);
      const selected = selectLatestQuote(result.value, fallback)!; quotes.push(selected);
      if (selected !== result.value && result.value.asOf.slice(0, 10) < selected.asOf) errors.push(`${selected.symbol} 报价落后于日线，使用较新的日收盘日期。`);
    }
    else {
      errors.push(`${INDEX_DEFINITIONS[i].symbol} 报价暂未更新：${errorMessage(result.reason)}`);
      const previous = quoteCache?.value.quotes.find(q => q.symbol === INDEX_DEFINITIONS[i].symbol); if (previous) quotes.push(previous);
    }
  });
  const value: VolatilityQuoteResponse = { quotes, fetchedAt: new Date().toISOString(), errors, stale: !!errors.length };
  quoteCache = { time: Date.now(), value }; return value;
}
export async function getVolatility(): Promise<VolatilityResponse> {
  const [histories, quotes] = await Promise.all([
    Promise.allSettled(INDEX_DEFINITIONS.map(item => loadHistory(item.symbol))), getVolatilityQuotes(),
  ]);
  const errors = [...quotes.errors]; const series: VolatilitySeries[] = INDEX_DEFINITIONS.map((item, i) => {
    const result = histories[i]; const cached = historyCache.get(item.symbol)?.value;
    if (result.status === 'rejected') errors.push(`${item.symbol} 历史暂未更新：${errorMessage(result.reason)}`);
    const value = result.status === 'fulfilled' ? result.value : cached;
    const history = value?.history ?? []; const last = history.at(-1);
    const fallback = dailyQuote(item.symbol, value);
    const quote = quotes.quotes.find(q => q.symbol === item.symbol) ?? null;
    const selected = selectLatestQuote(quote, fallback);
    if (quote && selected && quote !== selected && quote.asOf.slice(0, 10) < selected.asOf) errors.push(`${item.symbol} 报价落后于日线，使用较新的日收盘日期。`);
    return { symbol: item.symbol, name: item.name, kind: item.kind, history,
      quote: selected,
      coverage: { start: history[0]?.date ?? null, end: last?.date ?? null, count: history.length },
      sources: value?.sources ?? [], warnings: value?.warnings ?? [], historyFetchedAt: value?.fetchedAt,
    };
  });
  return { series, fetchedAt: new Date().toISOString(), errors: [...new Set(errors)], stale: !!errors.length };
}
