"use client";

import { useMemo, useState, useRef, useId, useEffect, type KeyboardEvent, type PointerEvent } from 'react';
import { monthNumber, VALUATION_WINDOWS, type ValuationYears } from '@/lib/valuation-analytics';
import type { PeObservation } from '@/lib/valuation-types';
import styles from './valuation.module.css';

export type ValuationLine = {
  key: 'price' | 'trailing' | 'forward';
  label: string;
  rows: PeObservation[];
  cadence: number;
  snapshots?: boolean;
  provisionalDate?: string;
};
const colors = { price: '#217f76', trailing: '#af6d23', forward: '#765eb0' };
const format = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const time = (date: string) => Date.parse(`${date}T00:00:00Z`);

function scale(rows: number[]) {
  const smallest = rows.length ? Math.min(...rows) : 0;
  const largest = rows.length ? Math.max(...rows) : 1;
  const span = Math.max(largest - smallest, largest * .06, .25);
  return { low: Math.max(0, smallest - span * .08), high: largest + span * .08 };
}

const dailyRanges = [1, 3, 0] as const;
type DailyRange = typeof dailyRanges[number];
type ChartPeriod = 'monthly' | 'daily';

function dailyStart(end: string, months: DailyRange) {
  if (!months) return '';
  const date = new Date(time(end));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months + 1, 0));
  lastDay.setUTCDate(Math.min(date.getUTCDate(), lastDay.getUTCDate()));
  return lastDay.toISOString().slice(0, 10);
}

// A missing weekday leaves a visible break. Source observations dated at weekends retain their dates.
function consecutiveDays(from: string, to: string) {
  const start = time(from), stop = time(to), day = 86_400_000;
  if (stop - start > 3 * day) return false;
  for (let value = start + day; value < stop; value += day) {
    const weekday = new Date(value).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return false;
  }
  return true;
}

export default function ValuationChart({ name, lines, end, period = 'monthly' }: {
  name: string; lines: ValuationLine[]; end: string; period?: ChartPeriod;
}) {
  const [years, setYears] = useState<ValuationYears>(30);
  const [hidden, setHidden] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dailyRange, setDailyRange] = useState<DailyRange>(1);
  const [width, setWidth] = useState(920);
  const container = useRef<HTMLDivElement>(null);
  const help = useId();
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const firstMonth = monthNumber(end) - years * 12 + 1;
  const daily = period === 'daily';
  const firstDay = daily && end ? dailyStart(end, dailyRange) : '';
  const shown = useMemo(() => lines.filter(line => !hidden.includes(line.key)).map(line => ({
    ...line, rows: line.rows.filter(row => row.date <= end && (daily ? row.date >= firstDay : monthNumber(row.date) >= firstMonth)),
  })), [lines, hidden, end, firstMonth, firstDay, daily]);
  const dates = useMemo(() => Array.from(new Set(shown.flatMap(line => line.rows.map(row => row.date)))).sort(), [shown]);
  const periods = useMemo(() => daily ? dates : Array.from(new Set(dates.map(date => date.slice(0, 7)))), [dates, daily]);
  const priceLine = shown.find(line => line.key === 'price');
  const ratioLines = shown.filter(line => line.key !== 'price');
  const hasPrice = Boolean(priceLine?.rows.length);
  const hasRatio = ratioLines.some(line => line.rows.length);
  const left = hasPrice ? 65 : 16;
  const right = hasRatio ? 53 : 15;
  const height = width < 560 ? 275 : 315;
  const top = 14, bottom = 32;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const priceScale = scale(priceLine?.rows.map(row => row.value) ?? []);
  const peScale = scale(ratioLines.flatMap(line => line.rows.map(row => row.value)));
  const from = dates.length ? time(dates[0]) : 0;
  const to = dates.length ? time(dates[dates.length - 1]) : 1;
  const x = (date: string) => left + (to === from ? .5 : (time(date) - from) / (to - from)) * plotWidth;
  const y = (key: ValuationLine['key'], value: number) => {
    const axis = key === 'price' ? priceScale : peScale;
    return top + (axis.high - value) / (axis.high - axis.low) * plotHeight;
  };
  const visible = active && periods.includes(active) ? active : null;
  const highlighted = shown.map(line => ({ line, point: visible ? line.rows.find(row => (daily ? row.date : row.date.slice(0, 7)) === visible) : undefined }));
  const hoverDate = highlighted.map(item => item.point?.date ?? '').sort().at(-1);
  const ticks = Array.from({ length: width < 560 ? 3 : 6 }, (_, i) => i / (width < 560 ? 2 : 5));

  function inspect(event: PointerEvent<SVGSVGElement>) {
    if (!dates.length) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const pixel = (event.clientX - bounds.left) * width / bounds.width;
    const target = from + (to - from) * Math.max(0, Math.min(1, (pixel - left) / plotWidth));
    let closest = dates[0];
    for (const date of dates) if (Math.abs(time(date) - target) < Math.abs(time(closest) - target)) closest = date;
    setActive(daily ? closest : closest.slice(0, 7));
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || !periods.length) return;
    const last = periods.length - 1;
    const index = visible ? periods.indexOf(visible) : last;
    const positions: Record<string, number> = { ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(last, index + 1), Home: 0, End: last };
    if (event.key in positions) {
      event.preventDefault(); setActive(periods[positions[event.key]]);
    } else if (event.key === 'Escape') setActive(null);
  }
  return <div className={styles.chart} ref={container}>
    <div className={styles.chartTools}>
      <fieldset className={styles.checks}><legend className={styles.srOnly}>{name}估值曲线</legend>
        {lines.map(line => <label key={line.key} style={{ color: colors[line.key] }}>
          <input type="checkbox" aria-label={`显示${line.label}估值曲线`} checked={!hidden.includes(line.key)} style={{ accentColor: colors[line.key] }} onChange={() => setHidden(previous => previous.includes(line.key) ? previous.filter(key => key !== line.key) : [...previous, line.key])} />{line.label}
        </label>)}
      </fieldset>
      <div className={styles.range} role="group" aria-label="估值曲线历史范围">{daily
        ? dailyRanges.map(value => <button key={value} type="button" aria-pressed={value === dailyRange} onClick={() => { setDailyRange(value); setActive(null); }}>{value ? `近${value}个月` : '全部日线'}</button>)
        : VALUATION_WINDOWS.map(value => <button key={value} type="button" aria-pressed={value === years} onClick={() => { setYears(value); setActive(null); }}>{value}年</button>)}</div>
    </div>
    {dates.length > 0 ? <>
      <div className={styles.axisUnits}><span>{hasPrice && '指数点位 · 左轴'}</span><span>{hasRatio && '市盈率（倍）· 右轴'}</span></div>
      <div className={styles.plot} tabIndex={0} role="group" aria-label={`${name}指数与市盈率趋势图`} aria-describedby={help} onKeyDown={navigate} onBlur={() => setActive(null)}>
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true" onPointerDown={inspect} onPointerMove={inspect} onPointerLeave={e => { if (e.pointerType !== 'touch') setActive(null); }}>
          {[0,.25,.5,.75,1].map(fraction => {
            const tickY = top + plotHeight * (1 - fraction);
            return <g key={fraction}>
              <line x1={left} x2={width - right} y1={tickY} y2={tickY} stroke="#e2e9eb" strokeDasharray="3 5" />
              {hasPrice && <text x={left - 8} y={tickY + 4} textAnchor="end">{Math.round(priceScale.low + fraction * (priceScale.high - priceScale.low)).toLocaleString('en-US')}</text>}
              {hasRatio && <text x={width - right + 7} y={tickY + 4}>{(peScale.low + fraction * (peScale.high - peScale.low)).toFixed(1)}</text>}
            </g>;
          })}
          {(dates.length === 1 ? [.5] : ticks).map(fraction => <text key={fraction} x={left + fraction * plotWidth} y={height - 7} textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'}>{new Date(from + (to - from) * fraction).toISOString().slice(daily && to - from < 365 * 86_400_000 ? 5 : 0, daily ? 10 : 7)}</text>)}
          {shown.map(line => {
            const isolated: PeObservation[] = [];
            const connects = (a: string, b: string) => daily ? consecutiveDays(a, b) : monthNumber(b) - monthNumber(a) <= line.cadence;
            let path = '';
            line.rows.forEach((row, index, rows) => {
              const prior = rows[index - 1], next = rows[index + 1];
              const connectsPrevious = !line.snapshots && prior && connects(prior.date, row.date);
              const connectsNext = !line.snapshots && next && connects(row.date, next.date);
              if (!connectsPrevious && !connectsNext) isolated.push(row);
              if (!line.snapshots) path += `${connectsPrevious && row.date !== line.provisionalDate ? 'L' : 'M'}${x(row.date).toFixed(2)},${y(line.key, row.value).toFixed(2)} `;
            });
            return <g key={line.key} data-valuation-series={line.key}>
              {path && <path d={path} stroke={colors[line.key]} strokeDasharray={line.key === 'forward' ? '5 3' : undefined} strokeWidth={2} fill="none" strokeLinejoin="round" />}
              {isolated.map(row => <circle key={row.date} cx={x(row.date)} cy={y(line.key, row.value)} r="3.5" fill={colors[line.key]} />)}
              {line.provisionalDate && line.rows.filter(row => row.date === line.provisionalDate).map(row => {
                const prior = line.rows.at(-2);
                return <g key={row.date}>{prior && connects(prior.date, row.date) &&
                  <line x1={x(prior.date)} x2={x(row.date)} y1={y(line.key, prior.value)} y2={y(line.key, row.value)} stroke={colors[line.key]} strokeWidth="2" strokeDasharray="3 3" />}
                  <circle cx={x(row.date)} cy={y(line.key, row.value)} r="4" stroke={colors[line.key]} strokeWidth="2" fill="white" /></g>;
              })}
            </g>;
          })}
          {hoverDate && <line x1={x(hoverDate)} x2={x(hoverDate)} y1={top} y2={height - bottom} stroke="#8da0a5" strokeDasharray="4 4" />}
          {highlighted.map(({ line, point }) => point && <circle key={line.key} cx={x(point.date)} cy={y(line.key, point.value)} r="4" fill={colors[line.key]} stroke="#fff" strokeWidth="1.5" />)}
        </svg>
        {visible && <div className={styles.tooltip} role="status" style={hoverDate && x(hoverDate) < width / 2 ? { right: '2%' } : { left: '2%' }}><strong>{visible}</strong>
          {highlighted.map(({ line, point }) => <div key={line.key}><span style={{ color: colors[line.key] }}>{line.label}</span><b>{point ? `${format(point.value)}${line.key === 'price' ? ' 点' : ' 倍'}` : '—'}</b><small>{point?.date ?? '无观测'}{point && point.date === line.provisionalDate && ' · 待归档报价'}</small></div>)}
        </div>}
      </div>
      <p id={help} className={styles.chartHint}>{priceLine?.provisionalDate && '指数末端空心点为待归档报价。'}移动指针、点选图表或使用左右方向键，{daily ? '查看同一天的收盘点位和市盈率。空缺表示该序列当日没有观测。' : '查看当月各条线的原始观测日期和数值。'}</p>
    </> : <p className={styles.empty}>{shown.length ? '所选区间暂无可绘制的观测。' : '勾选上方曲线即可查看。'}</p>}
  </div>;
}
