/// <reference types="vite/client" />
"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import styles from "./chart.module.css";

export type ChartSeries = {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
};

export type ChartDatum = { date: string; [key: string]: string | number | null };

type PremiumChartProps = {
  data: ChartDatum[];
  series: ChartSeries[];
  unit?: string;
  height?: number;
  emptyText?: string;
  showBrush?: boolean;
  title?: string;
};

const isValue = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function chartScale(values: number[]) {
  if (!values.length) return { low: -1, high: 1, ticks: [-1, -0.5, 0, 0.5, 1] };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, Math.max(Math.abs(max), Math.abs(min)) * 0.12, 0.12);
  const rawStep = (span * 1.24) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10) * magnitude;
  const low = Math.floor((min - span * 0.10) / step) * step;
  const high = Math.ceil((max + span * 0.10) / step) * step;
  const ticks: number[] = [];
  for (let value = low; value <= high + step * 0.01; value += step) {
    ticks.push(Math.abs(value) < step * 0.001 ? 0 : value);
  }
  return { low, high, ticks };
}

function pathFor(
  data: ChartDatum[],
  key: string,
  x: (index: number) => number,
  y: (value: number) => number,
) {
  let path = "";
  let connected = false;
  data.forEach((point, index) => {
    const value = point[key];
    if (!isValue(value)) {
      connected = false;
      return;
    }
    path += `${connected ? "L" : "M"}${x(index).toFixed(2)},${y(value).toFixed(2)} `;
    connected = true;
  });
  return path;
}

function dateLabel(date: string, longRange: boolean, intraday: boolean) {
  if (intraday && /[T ]\d{2}:\d{2}/.test(date)) return date.match(/[T ](\d{2}:\d{2})/)?.[1] ?? date;
  if (/^\d{4}-\d{2}-\d{2}/.test(date)) return longRange ? date.slice(0, 7) : date.slice(5, 10);
  return date;
}

export default function PremiumChart({
  data,
  series,
  unit = "%",
  height = 330,
  emptyText = "暂无可绘制的数据，请选择基金或调整时间范围。",
  showBrush = false,
  title = "ETF 溢价率历史曲线",
}: PremiumChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [active, setActive] = useState<number | null>(null);
  const [window, setWindow] = useState<[number, number]>([0, Math.max(0, data.length - 1)]);
  const uid = useId().replace(/:/g, "");
  const hintId = `${uid}-hint`;

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width > 0) setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setWindow([0, Math.max(0, data.length - 1)]);
    setActive(null);
  }, [data.length, data[0]?.date, data[data.length - 1]?.date]);

  const start = showBrush ? Math.min(window[0], Math.max(0, data.length - 2)) : 0;
  const end = showBrush ? Math.min(Math.max(window[1], start + 1), data.length - 1) : data.length - 1;
  const visible = useMemo(() => data.slice(start, end + 1), [data, start, end]);
  const values = useMemo(() => visible.flatMap((point) => series.map((line) => point[line.key]).filter(isValue)), [visible, series]);
  const { low, high, ticks } = useMemo(() => chartScale(values), [values]);
  const chartHeight = Math.max(height, 190);
  const left = unit === "pp" ? 66 : 58;
  const right = 15;
  const top = 21;
  const bottom = 37;
  const plotWidth = Math.max(180, width - left - right);
  const plotHeight = chartHeight - top - bottom;
  const x = (index: number) => left + (index / Math.max(1, visible.length - 1)) * plotWidth;
  const y = (value: number) => top + (1 - (value - low) / (high - low)) * plotHeight;
  const activeIndex = active === null ? null : Math.min(active, visible.length - 1);
  const activePoint = activeIndex === null ? undefined : visible[activeIndex];
  const activeX = activeIndex === null ? 0 : x(activeIndex);
  const tooltipWidth = Math.min(260, width - 22);
  const tooltipLeft = Math.min(width - tooltipWidth - 8, Math.max(8, activeX + 18 + tooltipWidth > width ? activeX - tooltipWidth - 18 : activeX + 18));
  const tickCount = width < 500 ? 3 : 6;
  const xTicks = Array.from(new Set(Array.from({ length: tickCount }, (_, index) => Math.round((index * (visible.length - 1)) / (tickCount - 1)))));
  const longRange = visible.length > 150;
  const firstDate = Date.parse(visible[0]?.date ?? "");
  const lastDate = Date.parse(visible[visible.length - 1]?.date ?? "");
  const intraday = Number.isFinite(firstDate) && Number.isFinite(lastDate) && firstDate !== lastDate && lastDate - firstDate < 86_400_000;
  const decimals = high - low < 1 ? 2 : high - low < 10 ? 1 : 0;
  const hasData = values.length > 0 && data.length > 1 && series.length > 0;

  const pointAtPointer = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = (event.clientX - bounds.left) * (width / bounds.width);
    setActive(Math.max(0, Math.min(visible.length - 1, Math.round(((pointerX - left) / plotWidth) * (visible.length - 1)))));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !hasData) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const from = activeIndex ?? visible.length - 1;
      setActive(Math.max(0, Math.min(visible.length - 1, from + (event.key === "ArrowLeft" ? -1 : 1))));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : visible.length - 1);
    } else if (event.key === "Escape") setActive(null);
  };

  const overviewValues = useMemo(() => data.flatMap((point) => series.slice(0, 1).map((line) => point[line.key]).filter(isValue)), [data, series]);
  const overviewMin = overviewValues.length ? Math.min(...overviewValues) : 0;
  const overviewSpan = Math.max((overviewValues.length ? Math.max(...overviewValues) : 1) - overviewMin, 0.01);
  const overviewX = (index: number) => 6 + index / Math.max(1, data.length - 1) * (width - 12);
  const overviewY = (value: number) => 30 - ((value - overviewMin) / overviewSpan) * 22;
  const selectionStart = (start / Math.max(1, data.length - 1)) * 100;
  const selectionEnd = (end / Math.max(1, data.length - 1)) * 100;

  return (
    <div className={styles.root} ref={container}>
      <div
        className={styles.interaction}
        role="group"
        aria-label={title}
        aria-describedby={hintId}
        tabIndex={hasData ? 0 : undefined}
        onKeyDown={onKeyDown}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setActive(null); }}
      >
        <p id={hintId} className={styles.srOnly}>折线图。悬停或触摸可查看数值；键盘左右方向键逐日浏览，Home 查看起点，End 查看终点，Escape 收起提示。缺失数据保持断点。</p>
        {hasData ? (
          <>
            <svg
              className={styles.plot}
              viewBox={`0 0 ${width} ${chartHeight}`}
              width="100%"
              height={chartHeight}
              aria-hidden="true"
              onPointerMove={pointAtPointer}
              onPointerDown={pointAtPointer}
              onPointerLeave={(event) => { if (event.pointerType !== "touch") setActive(null); }}
            >
              <defs><clipPath id={`${uid}-plot`}><rect x={left - 2} y={top - 2} width={plotWidth + 4} height={plotHeight + 4} /></clipPath></defs>
              {ticks.map((tick) => (
                <g key={tick}>
                  <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? "#becbd4" : "#e9edf1"} strokeDasharray={tick === 0 ? "5 4" : "3 5"} />
                  <text x={left - 10} y={y(tick)} dy="0.35em" textAnchor="end" className={styles.axis}>{tick.toFixed(decimals)}{unit}</text>
                </g>
              ))}
              {xTicks.map((index) => (
                <text key={index} x={x(index)} y={chartHeight - 11} textAnchor={index === 0 ? "start" : index === visible.length - 1 ? "end" : "middle"} className={styles.axis}>
                  {dateLabel(visible[index]?.date ?? "", longRange, intraday)}
                </text>
              ))}
              <g clipPath={`url(#${uid}-plot)`}>
                {series.map((line) => (
                  <path key={line.key} d={pathFor(visible, line.key, x, y)} fill="none" stroke={line.color} strokeWidth={line.dashed ? 1.7 : 2.2} strokeDasharray={line.dashed ? "6 5" : undefined} strokeLinejoin="round" strokeLinecap="round" opacity={line.dashed ? 0.8 : 1} />
                ))}
              </g>
              {activePoint && activeIndex !== null && (
                <g>
                  <line x1={activeX} x2={activeX} y1={top} y2={top + plotHeight} stroke="#a4b5c3" strokeDasharray="4 4" />
                  {series.map((line) => isValue(activePoint[line.key]) ? <circle key={line.key} cx={activeX} cy={y(activePoint[line.key] as number)} r={4} fill={line.color} stroke="white" strokeWidth={2} /> : null)}
                </g>
              )}
              <rect x={left} y={top} width={plotWidth} height={plotHeight} fill="transparent" />
            </svg>
            {activePoint && (
              <div className={styles.tooltip} style={{ left: tooltipLeft, top: 7, width: tooltipWidth }} role="status" aria-live="polite">
                <div className={styles.tooltipDate}>{activePoint.date.replace("T", " ").replace("Z", " UTC")}</div>
                {series.map((line) => (
                  <div className={styles.tooltipRow} key={line.key}>
                    <span className={styles.tooltipLabel}><span className={styles.swatch} style={{ background: line.color }} />{line.label}</span>
                    <strong>{isValue(activePoint[line.key]) ? `${(activePoint[line.key] as number).toFixed(2)}${unit}` : "—"}</strong>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className={styles.empty} style={{ minHeight: chartHeight }}>
            <svg width="54" height="42" viewBox="0 0 54 42" fill="none" aria-hidden="true"><path d="M5 4v32h45" stroke="#c9d6df" strokeWidth="1.6" /><path d="m10 27 10-9 8 5 9-13 10 5" stroke="#9ab1bf" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx="37" cy="10" r="3" fill="#b0c5d2" /></svg>
            <p>{data.length === 1 ? "仅有 1 个观测点，至少需要 2 个观测点才能展示走势。" : emptyText}</p>
          </div>
        )}
      </div>
      {showBrush && hasData && data.length > 2 && (
        <div className={styles.brushContainer}>
          <div className={styles.brush}>
            <svg viewBox={`0 0 ${width} 38`} height="38" width="100%" aria-hidden="true">
              {series[0] && <path d={pathFor(data, series[0].key, overviewX, overviewY)} stroke="#a7bcc8" strokeWidth="1.2" fill="none" />}
            </svg>
            <span className={styles.brushSelection} style={{ left: `${selectionStart}%`, width: `${selectionEnd - selectionStart}%` }} />
            <input
              className={`${styles.range} ${styles.rangeStart}`}
              type="range"
              min="0"
              max={data.length - 1}
              value={start}
              aria-label="图表起始日期"
              aria-valuetext={data[start]?.date}
              onChange={(event) => { setWindow([Math.min(Number(event.target.value), end - 1), end]); setActive(null); }}
            />
            <input
              className={`${styles.range} ${styles.rangeEnd}`}
              type="range"
              min="0"
              max={data.length - 1}
              value={end}
              aria-label="图表结束日期"
              aria-valuetext={data[end]?.date}
              onChange={(event) => { setWindow([start, Math.max(Number(event.target.value), start + 1)]); setActive(null); }}
            />
          </div>
          <div className={styles.brushCaption}><span>{data[start]?.date} — {data[end]?.date}</span><span>拖动两端，查看局部走势</span></div>
        </div>
      )}
    </div>
  );
}

export function MiniSparkline({ values, color, width = 108, height = 32 }: { values: number[]; color: string; width?: number; height?: number }) {
  const finiteValues = values.filter(isValue);
  if (finiteValues.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const min = Math.min(...finiteValues);
  const max = Math.max(...finiteValues);
  const span = Math.max(max - min, 0.001);
  let started = false;
  const path = values.map((value, index) => {
    if (!isValue(value)) { started = false; return ""; }
    const point = `${started ? "L" : "M"}${(2 + index / Math.max(1, values.length - 1) * (width - 4)).toFixed(2)},${(height - 3 - (value - min) / span * (height - 6)).toFixed(2)}`;
    started = true;
    return point;
  }).join(" ");
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" aria-hidden="true"><path d={path} stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
