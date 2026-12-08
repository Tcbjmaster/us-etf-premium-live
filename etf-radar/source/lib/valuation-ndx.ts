import type { IndexValuation, PeObservation, PeTrack } from './valuation-types';

import type { HomPayload } from './valuation-hom';
// @ts-expect-error Native Node type stripping requires an explicit source extension.
import { homDaily, homJsonUrl, homSource, homTerms } from './valuation-hom.ts';

const trailingUrl = 'https://qdiilens.com/v1/indices/nasdaq-100/valuation';
const qdiiPanel = 'https://qdiilens.com/analysis/nasdaq-100';
const forwardUrl = homJsonUrl('NDX');

const trailing: PeTrack = {
  id: 'NDX-QDII-weekly-monthly-mean-v1',
  basis: '滚动 PE · 周度观测的月均值（TTM）',
  history: [],
  sources: [
    { name: 'QDII Lens · 周度指数估值', url: qdiiPanel },
    { name: 'QDII Lens · 采样及盈利口径', url: 'https://qdiilens.com/methodology' },
    { name: '雪球基金 · 指数估值中心', url: 'https://danjuanfunds.com/djmodule/value-center?navigationBarTransparent=1' },
    { name: 'Siblis Research · 长期独立参照', url: 'https://siblisresearch.com/data/nasdaq-100-pe-ratio/' },
  ],
  notes: [
    '本站按已结束的自然月，平均当月各周最后一次有效的指数 PE-TTM。每月至少两周；曲线日期为月末，统计以各月均值比较。',
    '来源为 QDII Lens 采录的雪球基金周度估值，盈利调整细节未披露。最新周度观测单独列示。',
    '独立长期参照：Siblis Research 按标准化盈利统计，2026-10-31 为 32.76 倍，处于 1995 年以来第 69 百分位。此读数单列，曲线和窗口统计沿用各自的数据口径。',
  ],
  comparison: 'regular',
  frequency: 'monthly',
};

const forward: PeTrack = {
  id: 'NDX-dl-blended-fy1fy2',
  basis: '未来十二个月预测 PE（按持仓权重及未来两个财年盈利预测折算）',
  history: [],
  sources: [homSource('NDX'), homTerms],
  notes: ['数据源在美股收盘后更新。远期曲线采用当日预测存档，历史终端周度一致预期另列。'],
  comparison: 'regular',
  frequency: 'daily',
  embedUrl: 'https://historyofmarket.com/embed/ndx-forward-pe?lang=cn&theme=light',
};

async function sourceJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'ETF valuation research (public data)' },
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

function validObservation(date: unknown, value: unknown, today: string): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date &&
    typeof value === 'number' && Number.isFinite(value) && value > 0;
}

type QdiiPayload = {
  meta?: { is_mock?: boolean };
  data?: {
    index?: string;
    metric?: string;
    methodology?: string;
    frequency?: string;
    status?: string;
    points?: { source_date: string; pe_ttm: number }[];
  };
};

async function getTrailing(today: string): Promise<PeTrack> {
  const payload = await sourceJson<QdiiPayload>(trailingUrl);
  const data = payload?.data;
  if (payload?.meta?.is_mock !== false || data?.index !== 'nasdaq-100' || data.metric !== 'pe_ttm' ||
      data.methodology !== 'danjuan-pe-ttm-v1' || data.frequency !== 'weekly_sampled' ||
      data.status !== 'available' || !Array.isArray(data.points)) throw new Error('Invalid NDX trailing series');

  // Derive equal-week monthly averages in memory. Only the resulting monthly
  // aggregates and one dated spot citation are returned by this application.
  const byMonth = new Map<string, Map<number, PeObservation>>();
  const currentMonth = today.slice(0, 7);
  let latest: PeObservation | undefined;
  for (const { source_date: date, pe_ttm: value } of data.points) {
    if (!validObservation(date, value, today)) continue;
    if (!latest || date >= latest.date) latest = { date, value };
    const month = date.slice(0, 7);
    if (month >= currentMonth) continue;
    const day = new Date(date);
    const monday = day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000;
    const weeks = byMonth.get(month) ?? new Map<number, PeObservation>();
    const old = weeks.get(monday);
    if (!old || date >= old.date) weeks.set(monday, { date, value });
    byMonth.set(month, weeks);
  }
  const history: PeObservation[] = [];
  for (const [month, weeks] of byMonth) {
    if (weeks.size < 2) continue;
    const sum = Array.from(weeks.values()).reduce((total, point) => total + point.value, 0);
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
    history.push({ date: monthEnd.toISOString().slice(0, 10), value: Number((sum / weeks.size).toFixed(2)) });
  }
  if (!latest || !history.length) throw new Error('No completed monthly NDX averages');
  return {
    ...trailing, history: history.sort((a, b) => a.date.localeCompare(b.date)),
    reference: { ...latest, basis: '最新周度 PE-TTM（单期观测）', source: { name: 'QDII Lens · 雪球基金', url: qdiiPanel } },
  };
}

export async function getNdxValuation(): Promise<IndexValuation> {
  const fetchedAt = new Date().toISOString();
  const today = fetchedAt.slice(0, 10);
  const [ttm, daily] = await Promise.allSettled([getTrailing(today), sourceJson<HomPayload>(forwardUrl)]);
  const model = homDaily('NDX', daily.status === 'fulfilled' ? daily.value : null, today);
  if (ttm.status === 'rejected' && !model.dailyTrailing && !model.forward.length) throw new Error('NDX valuation sources unavailable');
  const warnings: string[] = [];
  if (ttm.status === 'rejected') warnings.push('月均滚动 PE 本轮未更新，保留上次观测日期。');
  if (!model.dailyTrailing) warnings.push('日度滚动 PE 本轮未更新，保留上次观测日期。');
  if (!model.forward.length) warnings.push('远期 PE 本轮未更新，保留上次观测日期。');
  return {
    symbol: 'NDX', fetchedAt,
    trailing: ttm.status === 'fulfilled' ? ttm.value : trailing,
    ...(model.dailyTrailing ? { dailyTrailing: model.dailyTrailing } : {}),
    forward: { ...forward, ...model.credit, history: model.forward },
    warnings, stale: warnings.length > 0,
  };
}
