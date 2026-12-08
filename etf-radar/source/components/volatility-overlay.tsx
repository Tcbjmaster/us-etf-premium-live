"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { VolatilitySeries, VolatilitySymbol } from "@/lib/volatility-data";
import styles from "./volatility-overlay.module.css";

const LINES = [
  { symbol: "VIX", name: "VIX", detail: "标普恐慌指数", kind: "volatility", color: "#b77729", dash: "4 3" },
  { symbol: "VXN", name: "VXN", detail: "纳指恐慌指数", kind: "volatility", color: "#9362c7", dash: "8 3" },
  { symbol: "SPX", name: "标普 500", detail: "SPX", kind: "equity", color: "#078572", dash: undefined },
  { symbol: "NDX", name: "纳斯达克 100", detail: "NDX", kind: "equity", color: "#397bb8", dash: undefined },
] as const;
type Range = "1m" | "3m" | "1y" | "5y" | "10y" | "30y" | "all";
type Mode = "normalized" | "level";
type Point = { date: string; values: Partial<Record<VolatilitySymbol, number>> };
const RANGES: { key: Range; label: string }[] = [{ key: "1m", label: "近 1 月" }, { key: "3m", label: "近 3 月" }, { key: "1y", label: "近 1 年" }, { key: "5y", label: "近 5 年" }, { key: "10y", label: "近 10 年" }, { key: "30y", label: "近 30 年" }, { key: "all", label: "全部" }];
const ALL_SYMBOLS: VolatilitySymbol[] = LINES.map(line => line.symbol);
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const number = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const axisNumber = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 1 });
function rangeStart(end: string, range: Range) {
  if (range === "all") return undefined;
  const date = new Date(`${end}T00:00:00Z`);
  if (range.endsWith("m")) date.setUTCMonth(date.getUTCMonth() - Number(range.slice(0, -1)));
  else date.setUTCFullYear(date.getUTCFullYear() - Number(range.slice(0, -1)));
  return date.toISOString().slice(0, 10);
}
function scale(input: number[], baseline?: number) {
  const values = baseline == null ? input : [...input, baseline];
  if (!values.length) return { low: 0, high: 1, ticks: [0, .25, .5, .75, 1] };
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  const span = Math.max(max - min, max * .05, .1);
  const low = Math.max(0, min - span * .08), high = max + span * .09;
  return { low, high, ticks: Array.from({ length: 5 }, (_, i) => low + i * (high - low) / 4) };
}

/** A separate four-line view. Only currently selected histories constrain dates and scales. */
export default function VolatilityOverlay({ series }: { series: VolatilitySeries[] }) {
  const [selected, setSelected] = useState<VolatilitySymbol[]>(ALL_SYMBOLS);
  const [range, setRange] = useState<Range>("1y");
  const [mode, setMode] = useState<Mode>("normalized");
  const [bounds, setBounds] = useState<[number, number]>([0, Number.MAX_SAFE_INTEGER]);
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(960);
  const container = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/:/g, "");
  const activeLines = useMemo(() => LINES.filter(line => selected.includes(line.symbol)), [selected]);
  const common = useMemo(() => {
    if (!activeLines.length) return [];
    const maps = activeLines.map(line => {
      const rows = series.find(item => item.symbol === line.symbol)?.history ?? [];
      return new Map(rows.filter(row => validDate(row.date) && Number.isFinite(row.close) && row.close > 0).map(row => [row.date, row.close]));
    });
    return [...maps[0].keys()].sort().filter(date => maps.every(map => map.has(date))).map(date => ({ date, values: Object.fromEntries(activeLines.map((line, i) => [line.symbol, maps[i].get(date)!])) })) as Point[];
  }, [series, activeLines]);
  const points = useMemo(() => {
    const last = common.at(-1)?.date;
    if (!last) return [];
    const start = rangeStart(last, range);
    return start ? common.filter(point => point.date >= start) : common;
  }, [common, range]);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setBounds([0, Number.MAX_SAFE_INTEGER]); setActive(null); }, [selected, range, points[0]?.date, points.at(-1)?.date, mode]);
  const start = Math.min(bounds[0], Math.max(0, points.length - 2));
  const end = Math.min(Math.max(bounds[1], start + 1), points.length - 1);
  const visible = useMemo(() => points.slice(start, end + 1), [points, start, end]);
  const valueFor = (point: Point, symbol: VolatilitySymbol) => mode === "normalized" ? point.values[symbol]! / visible[0].values[symbol]! * 100 : point.values[symbol]!;
  const hasEquity = activeLines.some(line => line.kind === "equity");
  const hasFear = activeLines.some(line => line.kind === "volatility");
  const useLeft = mode === "normalized" || hasEquity;
  const useRight = mode === "level" && hasFear;
  const leftScale = scale(visible.flatMap(point => activeLines.filter(line => mode === "normalized" || line.kind === "equity").map(line => valueFor(point, line.symbol))), mode === "normalized" ? 100 : undefined);
  const rightScale = scale(visible.flatMap(point => activeLines.filter(line => line.kind === "volatility").map(line => point.values[line.symbol]!)));
  const height = width < 500 ? 350 : 420;
  const left = useLeft ? width < 500 ? 50 : 69 : 21;
  const right = useRight ? width < 500 ? 45 : 62 : 22;
  const top = 25, bottom = 34;
  const plotWidth = Math.max(100, width - left - right), plotHeight = height - top - bottom;
  const x = (index: number) => left + (visible.length <= 1 ? .5 : index / (visible.length - 1)) * plotWidth;
  const y = (value: number, kind: "equity" | "volatility") => {
    const axis = mode === "level" && kind === "volatility" ? rightScale : leftScale;
    return top + (axis.high - value) / (axis.high - axis.low) * plotHeight;
  };
  const path = (line: typeof LINES[number]) => visible.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(2)},${y(valueFor(point, line.symbol), line.kind).toFixed(2)}`).join(" ");
  const activeIndex = active == null || !visible.length ? null : Math.max(0, Math.min(active, visible.length - 1));
  const current = activeIndex == null ? null : visible[activeIndex];
  const activeX = activeIndex == null ? 0 : x(activeIndex);
  const tooltipWidth = Math.min(mode === "normalized" ? 340 : 290, width - 18);
  const tooltipLeft = Math.max(9, Math.min(width - tooltipWidth - 9, activeX + tooltipWidth + 20 > width ? activeX - tooltipWidth - 14 : activeX + 14));
  const tickCount = width < 500 ? 3 : 6;
  const xTicks = visible.length ? [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round(i * (visible.length - 1) / (tickCount - 1))))] : [];
  const pointer = (event: PointerEvent<SVGSVGElement>) => {
    if (!visible.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, Math.min(visible.length - 1, Math.round(((event.clientX - rect.left) * width / rect.width - left) / plotWidth * (visible.length - 1)))));
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.currentTarget !== event.target || !visible.length) return;
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Home" || event.key === "End") setActive(event.key === "Home" ? 0 : visible.length - 1);
      else setActive(Math.max(0, Math.min(visible.length - 1, (activeIndex ?? visible.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
    } else if (event.key === "Escape") setActive(null);
  };
  const toggle = (symbol: VolatilitySymbol) => setSelected(prior => prior.includes(symbol) ? prior.filter(item => item !== symbol) : [...prior, symbol]);
  const actualYears = points.length > 1 ? (Date.parse(points.at(-1)!.date) - Date.parse(points[0].date)) / 86_400_000 / 365.25 : 0;
  const shortVxn = range === "30y" && selected.includes("VXN") && points.length > 0 && actualYears < 29.9;

  return <section className={styles.panel} id="volatility-overlay" aria-labelledby={`${uid}-title`}>
    <div className={styles.heading}><div><h3 id={`${uid}-title`}>四指数同图对比</h3><p>把 VIX、VXN、标普500和纳斯达克100放在一张图中，勾选你想看的曲线。</p></div><span className={styles.badge}>独立对比图</span></div>
    <div className={styles.selectionRow}><fieldset className={styles.choices}><legend className={styles.srOnly}>选择四指数图显示的曲线</legend>{LINES.map(line => <label key={line.symbol} className={`${styles.choice} ${selected.includes(line.symbol) ? styles.checked : ""}`}><input type="checkbox" checked={selected.includes(line.symbol)} onChange={() => toggle(line.symbol)} aria-label={`显示 ${line.name} 曲线`} style={{ accentColor: line.color }} /><i style={{ background: line.color }} /><span><strong>{line.name}</strong><small>{line.detail}</small></span></label>)}</fieldset><div className={styles.actions}><button type="button" onClick={() => setSelected([...ALL_SYMBOLS])} disabled={selected.length === 4}>全选</button><button type="button" onClick={() => setSelected([])} disabled={!selected.length}>清空</button></div></div>
    <div className={styles.toolbar}><div className={styles.segmented} role="group" aria-label="四指数图显示方式">{([{ key: "normalized", label: "共同基期 100" }, { key: "level", label: "原始点位 · 双轴" }] as const).map(item => <button key={item.key} type="button" aria-pressed={mode === item.key} className={mode === item.key ? styles.selected : ""} onClick={() => setMode(item.key)}>{item.label}</button>)}</div><div className={styles.segmented} role="group" aria-label="四指数图历史范围">{RANGES.map(item => <button key={item.key} type="button" aria-pressed={range === item.key} className={range === item.key ? styles.selected : ""} onClick={() => setRange(item.key)}>{item.label}</button>)}</div></div>
    <div className={styles.coverage} aria-live="polite"><strong>已选 {selected.length} / 4 条曲线</strong>{points.length > 0 && <><span>{points[0].date} 至 {points.at(-1)!.date}</span><span>{points.length.toLocaleString()} 个共同日期 · 实际 {actualYears.toFixed(1)} 年</span></>}{shortVxn && <span className={styles.partial}>VXN 从2001年起有数据，当前组合不足30年</span>}</div>
    <div ref={container} className={styles.chartRoot}>
      {!!visible.length && <div className={styles.axisTitles}><span>{mode === "normalized" ? "共同基期 = 100 · 同一纵轴" : hasEquity ? "股票指数点位 · 左轴" : ""}</span><span>{useRight ? "恐慌指数点位 · 右轴" : ""}</span></div>}
      <div className={styles.chartInteraction} role="group" aria-label="四指数趋势叠加图" tabIndex={visible.length ? 0 : undefined} aria-describedby={`${uid}-hint`} onKeyDown={keyboard} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActive(null); }}>
        <p id={`${uid}-hint`} className={styles.srOnly}>左右方向键逐日查看全部已选曲线，Home 跳到起点，End 跳到末日，Escape 收起读数。下方滑块缩放日期范围。</p>
        {!visible.length ? <div className={styles.empty}><strong>{selected.length ? "暂无共同日期的有效历史" : "请选择要显示的曲线"}</strong><span>{selected.length ? "数据加载后自动更新；也可以减少选中指数，查看其真实可用历史。" : "勾选上方任意指数，或点击“全选”恢复四条趋势线。"}</span></div> : <>
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className={styles.chartSvg} aria-hidden="true" onPointerMove={pointer} onPointerDown={pointer} onPointerLeave={event => { if (event.pointerType !== "touch") setActive(null); }}>
            <defs><clipPath id={`${uid}-clip`}><rect x={left} y={top} width={plotWidth} height={plotHeight} /></clipPath></defs>
            {(useLeft ? leftScale : rightScale).ticks.map((tick, index) => { const axisY = y(tick, useLeft ? "equity" : "volatility"); return <g key={index}><line x1={left} x2={width - right} y1={axisY} y2={axisY} stroke="#e4ecef" strokeDasharray="3 5" />{useLeft && <text x={left - 9} y={axisY + 4} textAnchor="end" className={styles.axisText}>{axisNumber(tick)}</text>}</g>; })}
            {useRight && rightScale.ticks.map((tick, index) => <text key={index} x={width - right + 8} y={y(tick, "volatility") + 4} className={styles.axisText}>{axisNumber(tick)}</text>)}
            {xTicks.map(index => <text key={index} x={x(index)} y={height - 9} textAnchor={visible.length === 1 ? "middle" : index === 0 ? "start" : index === visible.length - 1 ? "end" : "middle"} className={styles.axisText}>{visible.length > 400 ? visible[index].date.slice(0, 7) : visible[index].date.slice(5)}</text>)}
            <g clipPath={`url(#${uid}-clip)`}>
              {mode === "normalized" && <line x1={left} x2={width - right} y1={y(100, "equity")} y2={y(100, "equity")} stroke="#aabec6" strokeDasharray="5 5" />}
              {activeLines.map(line => visible.length === 1 ? <circle key={line.symbol} cx={x(0)} cy={y(valueFor(visible[0], line.symbol), line.kind)} r="4" fill={line.color} /> : <path key={line.symbol} data-series={line.symbol} d={path(line)} fill="none" stroke={line.color} strokeWidth={line.kind === "equity" ? 2.1 : 1.8} strokeDasharray={line.dash} strokeLinejoin="round" strokeLinecap="round" />)}
              {current && activeIndex != null && <><line x1={activeX} x2={activeX} y1={top} y2={height - bottom} stroke="#6a8b99" strokeDasharray="4 4" />{activeLines.map(line => <circle key={line.symbol} cx={activeX} cy={y(valueFor(current, line.symbol), line.kind)} r="4" fill={line.color} stroke="white" strokeWidth="2" />)}</>}
            </g>
          </svg>
          {current && <div className={styles.tooltip} role="status" style={{ left: tooltipLeft, width: tooltipWidth }}><strong>{current.date}</strong><div className={styles.tooltipHeader}><span>已选指数</span><span>原始点位{mode === "normalized" ? " / 基期值" : ""}</span></div>{activeLines.map(line => <div key={line.symbol} className={styles.tooltipLine}><span><i style={{ background: line.color }} />{line.name}</span><b>{number(current.values[line.symbol]!)}{mode === "normalized" && <small> / {number(valueFor(current, line.symbol))}</small>}</b></div>)}</div>}
        </>}
      </div>
      {visible.length > 0 && <div className={styles.legend}>{activeLines.map(line => <span key={line.symbol}><i style={{ borderColor: line.color, borderTopStyle: line.dash ? "dashed" : "solid" }} />{line.name}</span>)}</div>}
      {points.length > 1 && <div className={styles.brush}><label><span>起点</span><input type="range" aria-label="四指数图起始日期" min={0} max={Math.max(0, points.length - 2)} value={start} onChange={event => { setBounds([Math.min(Number(event.target.value), end - 1), end]); setActive(null); }} /></label><label><span>终点</span><input type="range" aria-label="四指数图结束日期" min={1} max={points.length - 1} value={end} onChange={event => { setBounds([start, Math.max(Number(event.target.value), start + 1)]); setActive(null); }} /></label><div><span>{visible[0]?.date}</span><span>{visible.at(-1)?.date}</span></div></div>}
    </div>
    <p className={styles.footnote}>{mode === "normalized" ? `可见区间首日${visible[0] ? `（${visible[0].date}）` : ""}分别设为100，便于比较变化幅度；VIX/VXN的变化不等于可投资收益。` : "标普500与纳斯达克100共用左轴，VIX与VXN共用右轴；两侧刻度不同，线条交点没有买卖含义。"} 仅使用已选指数都有记录的日期，不补齐缺失值。曲线随本页历史日线更新，顶部盘中报价不会写入日线。此处选择独立于原有两组对照与回测。</p>
  </section>;
}
