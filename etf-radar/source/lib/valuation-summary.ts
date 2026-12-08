import { monthlyObservations, priorValuationWindow, VALUATION_WINDOWS } from './valuation-analytics';
import type { ValuationWindow } from './valuation-analytics';
import type { PeObservation, PeSource, ValuationSymbol } from './valuation-types';

export type AggregateTrack = {
  basis: string;
  source: PeSource;
  latest: PeObservation;
  windows: ValuationWindow[];
  reference?: PeObservation & { windows: ValuationWindow[] };
};
export type ValuationSummary = {
  symbol: ValuationSymbol;
  fetchedAt: string;
  trailing?: AggregateTrack;
  forward?: AggregateTrack;
};

const sources = {
  SPX: { api: 'https://historyofmarket.com/api/sp500/forward-pe.json', page: 'https://historyofmarket.com/sp500/forward-pe/' },
  NDX: { api: 'https://historyofmarket.com/api/ndx/forward-pe.json', page: 'https://historyofmarket.com/nasdaq/ndx-forward-pe/' },
};

type SourceFile = {
  _canonical?: string;
  _attribution?: string;
  source?: { forwardFrequency?: string };
  forward?: unknown;
  forwardOwn?: unknown;
};

function validRows(input: unknown, ownEstimate = false): PeObservation[] {
  if (!Array.isArray(input)) return [];
  return input.filter(row => row && typeof row.date === 'string' && typeof row.value === 'number' &&
    (!ownEstimate || row.basis === 'dl-blended-fy1fy2')).map(({ date, value }) => ({ date, value }));
}

/** Never return the underlying terminal array. Each statistic summarizes distinct prior months. */
export function buildValuationSummary(symbol: ValuationSymbol, data: SourceFile, fetchedAt = new Date().toISOString()): ValuationSummary {
  if (data._canonical !== sources[symbol].api || data.source?.forwardFrequency !== 'weekly') {
    throw new Error('远期估值来源或采样频率发生变化');
  }
  const today = fetchedAt.slice(0, 10);
  const monthly = monthlyObservations(validRows(data.forward), today);
  const latest = monthly.at(-1);
  if (!latest || monthly.length < 13) throw new Error('远期估值的可比月份不足');
  const windows = (target: PeObservation) => VALUATION_WINDOWS.map(years => priorValuationWindow(monthly, target, years, 'regular'));
  const reference = monthlyObservations(validRows(data.forwardOwn, true), today).at(-1);
  return {
    symbol, fetchedAt,
    forward: {
      basis: '终端一致预期 · 未来十二个月',
      source: { name: 'History of Market (historyofmarket.com)', url: sources[symbol].page },
      latest, windows: windows(latest),
      ...(reference ? { reference: { ...reference, windows: windows(reference) } } : {}),
    },
  };
}

export async function getValuationSummary(symbol: ValuationSymbol): Promise<ValuationSummary> {
  const response = await fetch(sources[symbol].api, {
    headers: { Accept: 'application/json', 'User-Agent': 'ETF valuation research (public data)' },
    signal: AbortSignal.timeout(8500), cache: 'no-store',
  });
  if (!response.ok) throw new Error(`历史估值来源返回 HTTP ${response.status}`);
  return buildValuationSummary(symbol, await response.json() as SourceFile);
}
