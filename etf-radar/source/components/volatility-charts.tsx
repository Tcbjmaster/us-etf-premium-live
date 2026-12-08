"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./volatility.module.css";

export type VolatilityChartPoint = {
  date: string;
  equityClose: number;
  volatilityClose: number;
  equityDrawdown: number;
};
export type ComparisonMode = "level" | "normalized" | "drawdown";

type Props = {
  points: VolatilityChartPoint[];
  equityName: string;
  volatilityName: string;
  threshold: number;
  mode: ComparisonMode;
  focusDate?: string;
  markers?: { signalDate: string }[];
};

function scale(values: number[], include?: number) {
  const sample = include == null ? values : [...values, include];
  if (!sample.length) return { low: 0, high: 1, ticks: [0, .25, .5, .75, 1] };
  const min = Math.min(...sample), max = Math.max(...sample);
  const spread = Math.max(max - min, Math.abs(max) * .05, .1);
  const low = min - spread * .08, high = max + spread * .09;
  return { low, high, ticks: Array.from({ length: 5 }, (_, i) => low + i * (high - low) / 4) };
}

function axisNumber(value: number, suffix = "") {
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 0 : 1;
  return `${value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}${suffix}`;
}

/** Each axis explicitly retains its units. The tooltip reports original closes in every mode. */
export default function VolatilityComparisonChart({ points, equityName, volatilityName, threshold, mode, focusDate, markers = [] }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [active, setActive] = useState<number | null>(null);
  const [window, setWindow] = useState<[number, number]>([0, Math.max(0, points.length - 1)]);
  const uid = useId().replace(/:/g, "");
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setWindow([0, Math.max(0, points.length - 1)]); setActive(null); }, [points.length, points[0]?.date, points.at(-1)?.date, mode]);
  useEffect(() => {
    if (!focusDate) return;
    const index = points.findIndex(p => p.date === focusDate);
    if (index >= 0) { setWindow([0, Math.max(0, points.length - 1)]); setActive(index); }
  }, [focusDate, points]);

  const start = Math.min(window[0], Math.max(0, points.length - 2));
  const end = Math.min(Math.max(window[1], start + 1), points.length - 1);
  const visible = useMemo(() => points.slice(start, end + 1), [points, start, end]);
  const transformed = useMemo(() => {
    const first = visible[0];
    return visible.map(point => ({ ...point,
      left: mode === "normalized" ? point.equityClose / first.equityClose * 100 : mode === "drawdown" ? point.equityDrawdown : point.equityClose,
      right: mode === "normalized" ? point.volatilityClose / first.volatilityClose * 100 : point.volatilityClose,
    }));
  }, [visible, mode]);
  const leftScale = useMemo(() => scale(mode === "normalized" ? transformed.flatMap(p => [p.left, p.right]) : transformed.map(p => p.left), mode === "normalized" ? 100 : mode === "drawdown" ? 0 : undefined), [transformed, mode]);
  const rightScale = useMemo(() => mode === "normalized" ? leftScale : scale(transformed.map(p => p.right), threshold), [transformed, mode, leftScale, threshold]);
  const height = width < 500 ? 330 : 405;
  const left = width < 500 ? 55 : 70, right = width < 500 ? 45 : 64, top = 30, bottom = 35;
  const plotWidth = Math.max(150, width - left - right), plotHeight = height - top - bottom;
  const x = (i: number) => left + i / Math.max(1, visible.length - 1) * plotWidth;
  const yLeft = (v: number) => top + (leftScale.high - v) / (leftScale.high - leftScale.low) * plotHeight;
  const yRight = (v: number) => top + (rightScale.high - v) / (rightScale.high - rightScale.low) * plotHeight;
  const path = (key: "left" | "right", y: (v: number) => number) => transformed.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(" ");
  const activeIndex = active == null ? null : Math.max(0, Math.min(active, visible.length - 1));
  const current = activeIndex == null ? null : transformed[activeIndex];
  const activeX = activeIndex == null ? 0 : x(activeIndex);
  const tooltipWidth = Math.min(274, width - 20);
  const tooltipLeft = Math.max(10, Math.min(width - tooltipWidth - 10, activeX + tooltipWidth + 22 > width ? activeX - tooltipWidth - 18 : activeX + 18));
  const tickCount = width < 500 ? 3 : 6;
  const xTicks = Array.from(new Set(Array.from({ length: tickCount }, (_, i) => Math.round(i * (visible.length - 1) / (tickCount - 1)))));
  const markerDates = useMemo(() => new Set(markers.map(m => m.signalDate)), [markers]);
  const pointer = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, Math.min(visible.length - 1, Math.round(((event.clientX - bounds.left) * width / bounds.width - left) / plotWidth * (visible.length - 1)))));
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.currentTarget !== event.target) return;
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Home" || event.key === "End") setActive(event.key === "Home" ? 0 : visible.length - 1);
      else setActive(Math.max(0, Math.min(visible.length - 1, (activeIndex ?? visible.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
    } else if (event.key === "Escape") setActive(null);
  };
  const enough = visible.length > 1;
  const leftLabel = mode === "normalized" ? "共同基期 = 100" : mode === "drawdown" ? `${equityName} 回撤 %` : `${equityName} 点位`;
  const rightLabel = mode === "normalized" ? "同一纵轴" : `${volatilityName} 点位`;

  return <div className={styles.chartRoot} ref={container}>
    <div className={styles.axisTitles}><span>{leftLabel}</span><span>{rightLabel}</span></div>
    <div className={styles.chartInteraction} role="group" tabIndex={enough ? 0 : undefined} aria-label={`${equityName} 与 ${volatilityName} 趋势对照图`} aria-describedby={`${uid}-hint`} onKeyDown={keyboard} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setActive(null); }}>
      <p id={`${uid}-hint`} className={styles.srOnly}>左右方向键逐日查看，Home 跳到起点，End 跳到末日。原始点位与回撤视图分别标注左右轴；基期视图使用共同纵轴。滑块可缩放日期范围。</p>
      {!enough ? <div className={styles.chartEmpty}>等待两项指数在相同日期的有效记录。</div> : <>
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className={styles.chartSvg} aria-hidden="true" onPointerMove={pointer} onPointerDown={pointer} onPointerLeave={e => { if (e.pointerType !== "touch") setActive(null); }}>
          <defs><clipPath id={`${uid}-clip`}><rect x={left} y={top} width={plotWidth} height={plotHeight} /></clipPath></defs>
          {leftScale.ticks.map((t, i) => <g key={i}><line x1={left} x2={width - right} y1={yLeft(t)} y2={yLeft(t)} stroke="#e4ecef" strokeDasharray="3 5" /><text x={left - 10} y={yLeft(t) + 4} textAnchor="end" className={styles.axisText}>{axisNumber(t, mode === "drawdown" ? "%" : "")}</text></g>)}
          {mode !== "normalized" && rightScale.ticks.map((t, i) => <text key={i} x={width - right + 8} y={yRight(t) + 4} className={styles.rightAxisText}>{axisNumber(t)}</text>)}
          {xTicks.map(i => <text key={i} x={x(i)} y={height - 10} textAnchor={i === 0 ? "start" : i === visible.length - 1 ? "end" : "middle"} className={styles.axisText}>{visible.length > 400 ? visible[i]?.date.slice(0, 7) : visible[i]?.date.slice(5)}</text>)}
          <g clipPath={`url(#${uid}-clip)`}>
            {mode !== "normalized" && <><line x1={left} x2={width - right} y1={yRight(threshold)} y2={yRight(threshold)} stroke="#ba8b5b" strokeDasharray="6 5" opacity=".65" /><text x={left + 8} y={yRight(threshold) - 8} className={styles.thresholdText}>{volatilityName} 观察线 {threshold}</text></>}
            {mode === "normalized" && <line x1={left} x2={width - right} y1={yLeft(100)} y2={yLeft(100)} stroke="#a3b4bb" strokeDasharray="6 5" />}
            {mode === "drawdown" && <line x1={left} x2={width - right} y1={yLeft(0)} y2={yLeft(0)} stroke="#b6c8c7" />}
            <path d={path("right", yRight)} fill="none" stroke="#c58a4a" strokeWidth="1.65" strokeLinejoin="round" opacity=".88" />
            <path d={path("left", yLeft)} fill="none" stroke="#078572" strokeWidth="2.15" strokeLinejoin="round" />
            {transformed.map((p, i) => markerDates.has(p.date) ? <circle key={p.date} cx={x(i)} cy={height - bottom - 5} r="3" fill="#6c8eb0" /> : null)}
            {current && activeIndex != null && <><line x1={activeX} x2={activeX} y1={top} y2={height - bottom} stroke="#7c969f" strokeDasharray="4 4" /><circle cx={activeX} cy={yLeft(current.left)} r="4" fill="#078572" stroke="white" strokeWidth="2" /><circle cx={activeX} cy={yRight(current.right)} r="4" fill="#c58a4a" stroke="white" strokeWidth="2" /></>}
          </g>
        </svg>
        {current && <div className={styles.chartTooltip} role="status" style={{ left: tooltipLeft, width: tooltipWidth }}><strong>{current.date}</strong><div><span><i className={styles.equityDot} />{equityName}</span><b>{current.equityClose.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></div><div><span><i className={styles.volDot} />{volatilityName}</span><b>{current.volatilityClose.toFixed(2)}</b></div>{mode === "drawdown" && <div><span>指数区间回撤</span><b>{current.equityDrawdown.toFixed(2)}%</b></div>}{mode === "normalized" && <><div><span>指数 / 基期</span><b>{current.left.toFixed(2)}</b></div><div><span>恐慌值 / 基期</span><b>{current.right.toFixed(2)}</b></div></>}{markerDates.has(current.date) && <small>该日触发当前研究规则</small>}</div>}
      </>}
    </div>
    {enough && <div className={styles.chartBrush}><label><span>起点</span><input type="range" aria-label="对照图起始日期" min={0} max={Math.max(0, points.length - 2)} value={start} onChange={e => { const next = Number(e.target.value); setWindow([Math.min(next, end - 1), end]); setActive(null); }} /></label><label><span>终点</span><input type="range" aria-label="对照图结束日期" min={1} max={Math.max(1, points.length - 1)} value={end} onChange={e => { const next = Number(e.target.value); setWindow([start, Math.max(next, start + 1)]); setActive(null); }} /></label><div><span>{visible[0]?.date}</span><span>{visible.at(-1)?.date}</span></div></div>}
    <div className={styles.legend}><span><i className={styles.equityDot} />{equityName}{mode === "drawdown" ? " 回撤" : ""}</span><span><i className={styles.volDot} />{volatilityName}</span>{markers.length > 0 && <span><i className={styles.eventDot} />规则触发日</span>}<small>{mode === "normalized" ? "可见区间首日 = 100；恐慌指数变化不等于可投资收益" : "左右轴各自标注，线条交点没有买卖含义"}</small></div>
  </div>;
}
