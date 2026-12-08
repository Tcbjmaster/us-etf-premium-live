import type { PeObservation, PeTrack, ValuationSymbol } from './valuation-types';

export type HomPayload = {
  _license?: string;
  _attribution?: string;
  _canonical?: string;
  _terms?: string;
  _license_exceptions?: Record<string, string>;
  source?: { constituents?: string; perTicker?: string; trailingSeed?: string | null; trailingFrequency?: string };
  trailing?: unknown;
  forwardOwn?: unknown;
};

const sources = {
  SPX: {
    url: 'https://historyofmarket.com/api/sp500/forward-pe.json',
    page: 'https://historyofmarket.com/sp500/forward-pe/',
    constituents: 'S&P 500 index members',
    // Earlier dates in the same field are monthly seeds, ending 2026-03-01.
    dailyStart: '2026-05-08',
    trailingSeed: 'long-run monthly S&P 500 P/E, back to 1871',
  },
  NDX: {
    url: 'https://historyofmarket.com/api/ndx/forward-pe.json',
    page: 'https://historyofmarket.com/nasdaq/ndx-forward-pe/',
    constituents: 'Nasdaq 100 index members',
    dailyStart: '2026-05-11',
    trailingSeed: null,
  },
};

export const homTerms = { name: 'History of Market · 数据授权（CC BY 4.0）', url: 'https://historyofmarket.com/license/' };
export function homJsonUrl(symbol: ValuationSymbol) { return sources[symbol].url; }
export function homSource(symbol: ValuationSymbol) {
  return { name: 'History of Market (historyofmarket.com)', url: sources[symbol].page };
}

function dailyRows(raw: unknown, today: string, firstDate: string, basis?: string): PeObservation[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, number>();
  for (const row of raw) {
    if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
        row.date < firstDate || row.date > today || row.basis !== basis ||
        (row.frequency !== undefined && row.frequency !== 'daily') ||
        typeof row.value !== 'number' || !Number.isFinite(row.value) || row.value <= 0) continue;
    const instant = new Date(row.date);
    if (Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === row.date) byDate.set(row.date, row.value);
  }
  return Array.from(byDate, ([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

type HomResult = {
  dailyTrailing?: PeTrack;
  forward: PeObservation[];
  credit?: Pick<HomPayload, '_license' | '_attribution' | '_canonical' | '_terms'>;
};

export function homDaily(symbol: ValuationSymbol, raw: HomPayload | null, today: string): HomResult {
  const spec = sources[symbol];
  if (typeof raw?._license !== 'string' || !raw._license.includes('CC BY 4.0') ||
      typeof raw._attribution !== 'string' || !raw._attribution || raw._canonical !== spec.url ||
      raw._terms !== homTerms.url || !raw._license_exceptions || typeof raw._license_exceptions !== 'object' ||
      Array.isArray(raw._license_exceptions)) return { forward: [] };
  const credit = { _license: raw._license, _attribution: raw._attribution, _canonical: raw._canonical, _terms: raw._terms };
  // The third-party terminal history is a separate field and never enters this adapter.
  const forward = Object.hasOwn(raw._license_exceptions, 'forwardOwn')
    ? [] : dailyRows(raw.forwardOwn, today, '', 'dl-blended-fy1fy2');
  const source = raw.source;
  if (Object.hasOwn(raw._license_exceptions, 'trailing') || source?.constituents !== spec.constituents ||
      source.perTicker !== 'constituent trailing-twelve-month EPS, one snapshot per name' ||
      source.trailingSeed !== spec.trailingSeed ||
      (source.trailingFrequency !== undefined && source.trailingFrequency !== 'daily')) return { forward, credit };
  // Unmarked TTM rows belong to the current constituent model only after its verified start.
  // A new per-point method marker must be reviewed before joining it to this archive.
  const history = dailyRows(raw.trailing, today, spec.dailyStart);
  const dailyTrailing: PeTrack | undefined = history.length ? {
    id: symbol + '-hom-daily-constituents-ttm-v1',
    basis: '滚动十二个月 PE · 指数成份股市值加权估算（TTM）',
    frequency: 'daily', comparison: 'regular', history,
    sources: [homSource(symbol), homTerms],
    notes: [
      '来源按指数成份股市值权重，将加权价格总和除以加权过去十二个月每股盈利总和。',
      '本口径日度存档始于 ' + spec.dailyStart + '。日期采用来源标注的估值观测日，缺少观测的日期留空。',
    ],
    ...credit,
  } : undefined;
  return { dailyTrailing, forward, credit };
}
