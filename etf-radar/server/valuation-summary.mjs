import { monthlyObservations, priorValuationWindow, VALUATION_WINDOWS } from './valuation-analytics.mjs';
const sources = {
    SPX: { api: 'https://historyofmarket.com/api/sp500/forward-pe.json', page: 'https://historyofmarket.com/sp500/forward-pe/' },
    NDX: { api: 'https://historyofmarket.com/api/ndx/forward-pe.json', page: 'https://historyofmarket.com/nasdaq/ndx-forward-pe/' },
};
function validRows(input, ownEstimate = false) {
    if (!Array.isArray(input))
        return [];
    return input.filter(row => row && typeof row.date === 'string' && typeof row.value === 'number' &&
        (!ownEstimate || row.basis === 'dl-blended-fy1fy2')).map(({ date, value }) => ({ date, value }));
}
/** Never return the underlying terminal array. Each statistic summarizes distinct prior months. */
export function buildValuationSummary(symbol, data, fetchedAt = new Date().toISOString()) {
    if (data._canonical !== sources[symbol].api || data.source?.forwardFrequency !== 'weekly') {
        throw new Error('远期估值来源或采样频率发生变化');
    }
    const today = fetchedAt.slice(0, 10);
    const monthly = monthlyObservations(validRows(data.forward), today);
    const latest = monthly.at(-1);
    if (!latest || monthly.length < 13)
        throw new Error('远期估值的可比月份不足');
    const windows = (target) => VALUATION_WINDOWS.map(years => priorValuationWindow(monthly, target, years, 'regular'));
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
export async function getValuationSummary(symbol) {
    const response = await fetch(sources[symbol].api, {
        headers: { Accept: 'application/json', 'User-Agent': 'ETF valuation research (public data)' },
        signal: AbortSignal.timeout(8500), cache: 'no-store',
    });
    if (!response.ok)
        throw new Error(`历史估值来源返回 HTTP ${response.status}`);
    return buildValuationSummary(symbol, await response.json());
}
