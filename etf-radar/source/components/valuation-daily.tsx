"use client";

import { useMemo } from 'react';
import { median, percentile } from '@/lib/analytics';
import { valuationQuoteDay } from '@/lib/valuation-analytics';
import type { IndexValuation, PeObservation, PeTrack } from '@/lib/valuation-types';
import type { VolatilitySeries } from '@/lib/volatility-data';
import ValuationChart, { type ValuationLine } from './valuation-chart';
import styles from './valuation-daily.module.css';

type Props = { record: IndexValuation | undefined; series: VolatilitySeries | undefined; asOf: string };

function through(track: PeTrack | undefined, day: string) {
  const points = new Map<string, PeObservation>();
  for (const row of track?.history ?? []) {
    if (row.date <= day && row.value > 0 && Number.isFinite(row.value)) points.set(row.date, row);
  }
  return Array.from(points.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function DailyCard({ title, code, track, rows, day }: {
  title: string; code: 'TTM' | 'NTM'; track?: PeTrack; rows: PeObservation[]; day: string;
}) {
  const current = rows.at(-1);
  const prior = rows.slice(0, -1);
  const values = prior.map(row => row.value);
  const enough = values.length >= 20 && track?.comparison !== 'snapshots';
  const middle = enough ? median(values) : null;
  const rank = enough && current ? percentile(values, current.value) : null;
  return <article className={styles.card} aria-label={`${title}日度估值`}>
    <div className={styles.title}><h4>{title} <abbr title={code === 'TTM' ? '过去十二个月盈利' : '未来十二个月预测盈利'}>{code}</abbr></h4>
      <span>{code === 'TTM' ? '已披露盈利' : '预测盈利估算'}</span></div>
    <div className={styles.value}><strong>{current?.value.toFixed(2) ?? '—'}</strong><span>倍</span></div>
    <p className={styles.observation}>{current
      ? <>来源观测日 <time dateTime={current.date}>{current.date}</time>{current.date === day ? ' · 当日观测' : ' · 最近一期'}</>
      : '暂无日度观测'}</p>
    <p className={styles.method}>{track?.basis || (code === 'TTM' ? '过去十二个月滚动市盈率' : '未来十二个月预测市盈率')}</p>
    {current && <div className={styles.comparison}>
      <div><span>日样本中位数</span><strong>{middle === null ? '—' : `${middle.toFixed(2)} 倍`}</strong></div>
      <div><span>当前估值百分位</span><strong>{rank === null ? '—' : `${rank.toFixed(1)}%`}</strong></div>
      <p>{prior.length ? `${prior.length} 个历史观测日 · ${prior[0].date} 至 ${prior.at(-1)!.date}` : '尚无更早的观测'}{!enough && ' · 可比样本不足'}</p>
    </div>}
    {track && <div className={styles.sources}>{track.sources.map(({ name, url }) => <a href={url} key={url} target="_blank" rel="noreferrer">{name} ↗</a>)}</div>}
  </article>;
}

export default function ValuationDaily({ record, series, asOf }: Props) {
  const day = valuationQuoteDay(asOf) ?? '';
  const trailing = record?.dailyTrailing;
  // The native forward track contains the model's daily publications. Historical terminal tracks use a separate display path.
  const native = record?.forward;
  // Earlier public archives described these two daily histories by their monthly display frequency.
  const knownLegacy = native?.frequency === 'monthly' && (native.id === 'spx-hom-etf-holdings-fy1fy2-daily' || native.id === 'NDX-dl-blended-fy1fy2');
  const forward = native?.comparison !== 'snapshots' && (native?.frequency === 'daily' || knownLegacy) ? native : undefined;
  const ttm = useMemo(() => through(trailing, day), [trailing, day]);
  const ntm = useMemo(() => through(forward, day), [forward, day]);
  const first = [ttm[0]?.date, ntm[0]?.date].filter((date): date is string => !!date).sort()[0];
  const price = useMemo(() => first ? (series?.history ?? [])
    .filter(row => row.date >= first && row.date <= day && row.close > 0 && Number.isFinite(row.close))
    .map(row => ({ date: row.date, value: row.close })) : [], [series, first, day]);
  const lines: ValuationLine[] = [
    { key: 'price', label: '指数收盘', rows: price, cadence: 1 },
    { key: 'trailing', label: '滚动市盈率 TTM', rows: ttm, cadence: 1 },
    { key: 'forward', label: '远期市盈率 NTM', rows: ntm, cadence: 1 },
  ];
  const last = [price.at(-1)?.date, ttm.at(-1)?.date, ntm.at(-1)?.date].filter((date): date is string => !!date).sort().at(-1);
  const symbol = record?.symbol ?? series?.symbol;
  const name = symbol === 'NDX' ? '纳斯达克100' : symbol === 'SPX' ? '标普500' : '指数';
  return <section className={styles.section} aria-label={`${name}每日最新估值`}>
    <div className={styles.cards}>
      <DailyCard title="滚动市盈率" code="TTM" track={trailing} rows={ttm} day={day} />
      <DailyCard title="远期市盈率" code="NTM" track={forward} rows={ntm} day={day} />
    </div>
    {first && <p className={styles.explanation}>百分位以本次估值之前、同口径的全部日样本计算，至少需要 20 个观测日。百分位越高，当前估值在这段历史中越贵，相同值按半数计入。</p>}
    <div className={styles.chartHeader}><h4>指数与市盈率日线</h4>{first && last && <span>{first} 至 {last}</span>}</div>
    {first && last
      ? <ValuationChart period="daily" name={name} lines={lines} end={last} />
      : <p className={styles.explanation}>取得日度估值后，这里会显示指数与市盈率的对比走势。</p>}
    {first && <footer className={styles.footer}>
      <p>指数取交易日收盘点位。市盈率使用来源标注的观测日期，三条线可在不同日期更新。</p>
      {!!price.length && !!series?.sources.length && <div className={styles.sources}>指数日线来源 {series.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.name} ↗</a>)}</div>}
    </footer>}
  </section>;
}
