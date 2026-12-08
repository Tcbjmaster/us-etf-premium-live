import type { PeObservation, PeTrack, ValuationSymbol } from './valuation-types';

const provider = 'https://historyofmarket.com';
const panels = {
  SPX: { slug: 'sp500', panel: '/sp500/forward-pe/' },
  NDX: { slug: 'ndx', panel: '/nasdaq/ndx-forward-pe/' },
} as const;

/** Direct, on-screen display. The terminal observations must never enter a server archive or export. */
export async function fetchForwardDisplay(symbol: ValuationSymbol, signal?: AbortSignal): Promise<PeTrack> {
  const { slug, panel } = panels[symbol];
  const url = provider + '/api/' + slug + '/forward-pe.json';
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error('远期历史暂时无法载入');
  const body = await response.json() as {
    _canonical?: string;
    _attribution?: string;
    _license_exceptions?: { forward?: string };
    forward?: PeObservation[];
  };
  if (body._canonical !== url || !/display only/i.test(body._license_exceptions?.forward ?? '') ||
      !Array.isArray(body.forward) || !body._attribution) {
    throw new Error('远期历史来源信息有变');
  }
  const today = new Date().toISOString().slice(0, 10);
  const observations = new Map<string, number>();
  for (const p of body.forward) {
    if (!p || typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || p.date > today) continue;
    const time = Date.parse(p.date);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === p.date &&
        typeof p.value === 'number' && Number.isFinite(p.value) && p.value > 0) observations.set(p.date, p.value);
  }
  if (!observations.size) throw new Error('远期历史暂无有效样本');
  const history: PeObservation[] = Array.from(observations, ([date, value]) => ({ date, value })).sort((a,b) => a.date.localeCompare(b.date));
  return {
    id: symbol + '-terminal-forward-weekly',
    basis: '历史终端一致预期 · 未来12个月盈利',
    history, comparison: 'regular', frequency: 'monthly',
    sources: [{ name: body._attribution, url: provider + panel }, { name: '数据使用说明', url: provider + '/license/' }],
    notes: ['每月取来源最后一次有效观测，缺月留空。该序列与持仓加权的每日预测估算采用不同方法。'],
  };
}
