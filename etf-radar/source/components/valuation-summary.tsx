"use client";

import { archiveMode, dataFetch } from "@/lib/data-client";
import { DATA_UPDATED_EVENT } from "@/lib/update-status";

import { useEffect, useState } from 'react';
import type { ValuationWindow, ValuationYears } from '@/lib/valuation-analytics';
import type { ValuationSummary } from '@/lib/valuation-summary';
import type { ValuationSymbol } from '@/lib/valuation-types';
import styles from './valuation.module.css';

type Props = {
  symbol: ValuationSymbol;
  showTrailing: boolean;
  showForward: boolean;
  longYears?: ValuationYears;
  shortYears?: ValuationYears;
  autoRefresh?: boolean;
  revision?: number;
};

function SummaryRows({ windows, years }: { windows: ValuationWindow[]; years: ValuationYears[] }) {
  return <div className={styles.statGrid}>{years.map(year => {
    const row = windows.find(item => item.years === year);
    if (!row) return null;
    return <div key={year}><h5>近{year}年窗口</h5>
      {row.status === 'ready' && row.median !== null && row.percentile !== null && row.higherPct !== null ? <>
        <dl><div><dt>中位数</dt><dd>{row.median.toFixed(2)} 倍</dd></div>
          <div><dt>估值百分位</dt><dd className={styles.rank}>{row.percentile.toFixed(1)}%</dd></div></dl>
        <p>估值更高的月份占 {row.higherPct.toFixed(1)}%</p>
      </> : <p>可比月份不足</p>}
      <small>{row.count} 个月{row.first && row.last ? ` · ${row.first.slice(0, 7)} 至 ${row.last.slice(0, 7)}` : ''}</small>
    </div>;
  })}</div>;
}

export default function ValuationHistorySummary({ symbol, showTrailing, showForward, longYears = 30, shortYears = 3, autoRefresh = true, revision = 0 }: Props) {
  const [records, setRecords] = useState<Partial<Record<ValuationSymbol, ValuationSummary>>>({});
  const [unavailable, setUnavailable] = useState<ValuationSymbol | null>(null);
  useEffect(() => {
    if (!showForward && !showTrailing) return;
    const controller = new AbortController();
    async function load(url: string, archive: boolean) {
      const response = await dataFetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('估值统计暂未取得');
      const json = await response.json();
      const record = archive ? (json as Record<ValuationSymbol, ValuationSummary>)[symbol] : json as ValuationSummary;
      if (record?.symbol !== symbol || !record.fetchedAt || !record.forward?.windows?.length) throw new Error('估值统计暂未取得');
      if (controller.signal.aborted) return;
      setRecords(previous => previous[symbol] && previous[symbol]!.fetchedAt > record.fetchedAt
        ? previous : { ...previous, [symbol]: record });
      setUnavailable(null);
    }
    const refresh = async () => {
      const results = await Promise.allSettled([load('/data/valuation-summary.json', true), load('/api/valuation-summary?symbol=' + symbol, false)]);
      if (!controller.signal.aborted && results.every(result => result.status === 'rejected')) setUnavailable(symbol);
    };
    void refresh();
    const timer = autoRefresh ? setInterval(() => { if (!document.hidden) void refresh(); }, 15 * 60_000) : undefined;
    const onPublished = () => { if (autoRefresh && !document.hidden) void refresh(); };
    if (archiveMode) window.addEventListener(DATA_UPDATED_EVENT, onPublished);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener(DATA_UPDATED_EVENT, onPublished); };
  }, [symbol, showForward, showTrailing, autoRefresh, revision]);
  if (!showForward && !showTrailing) return null;
  const record = records[symbol];
  if (!record) return <p className={styles.chartHint} role="status">{unavailable === symbol ? '本站暂未取得长期估值统计。' : '正在读取本站长期估值统计…'}</p>;
  const years = [longYears, shortYears];
  const tracks = [showTrailing && record.trailing, showForward && record.forward].filter(item => !!item);
  return <>{tracks.map(track => <aside key={track.basis} className={styles.card} aria-label="历史估值统计">
    <div className={styles.cardTop}><h4>历史估值统计</h4><span>各月最后一次观测</span></div>
    <p className={styles.basis}>{track.basis} · 最近同口径读数 <strong>{track.latest.value.toFixed(2)} 倍</strong>（{track.latest.date}）</p>
    <SummaryRows windows={track.windows} years={years} />
    {track.reference && <div className={styles.cross}><strong>跨口径近似参照</strong>
      <p>{track.reference.date} 持仓加权的日度远期估算为 {track.reference.value.toFixed(2)} 倍。下方将它与历史终端样本比较，两种方法的持仓权重和盈利预测口径有差异。</p>
      <SummaryRows windows={track.reference.windows} years={years} /></div>}
    <p className={styles.basis}><a href={track.source.url} target="_blank" rel="noreferrer">{track.source.name} ↗</a></p>
  </aside>)}</>;
}
