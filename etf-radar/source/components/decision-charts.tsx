"use client";

import { useState } from "react";
import styles from "./decision.module.css";

export type DeviationBar = { code: string; name: string; relative: number | null; structural: number | null; elastic: number | null };
export type BoxSummary = { n: number; mean: number | null; median: number | null; winRate: number | null; q10: number | null; q25: number | null; q75: number | null; q90: number | null };
const number = (v: number | null | undefined) => v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`;

/** Two independent signed segments, so a negative elastic deviation can sit to the right of zero. */
export function DeviationBars({ rows, selected, onSelect }: { rows: DeviationBar[]; selected?: string; onSelect?: (code: string) => void }) {
  const finite = rows.flatMap(r => [r.relative, r.structural]).filter((n): n is number => n != null && Number.isFinite(n));
  const extent = Math.max(2.5, ...finite.map(Math.abs)) * 1.14;
  const left = 136, right = 678, width = 790, rowHeight = 42, top = 32;
  const x = (n: number) => left + (n + extent) / (2 * extent) * (right - left);
  const height = Math.max(100, rows.length * rowHeight + 70);
  return <div className={styles.deviationWrap}>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="各基金溢价偏离分解：常态基线与弹性偏离" className={styles.deviationSvg}>
      {[-2, 0, 2].map(t => <g key={t}><line x1={x(t)} x2={x(t)} y1={20} y2={height - 28} stroke={t === 0 ? "#a9b6bd" : "#dce5e7"} strokeDasharray={t === 0 ? undefined : "4 5"} /><text x={x(t)} y={height - 8} textAnchor="middle" fill="#7c8c94" fontSize="12">{t > 0 ? "+" : ""}{t} pp</text></g>)}
      {rows.map((r, i) => {
        const y = top + i * rowHeight;
        return <g key={r.code} role={onSelect ? "button" : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={`${r.name}，溢价偏离${number(r.relative)}pp，结构性${number(r.structural)}pp，弹性${number(r.elastic)}pp${onSelect ? "，设为当前持有" : ""}`} onClick={() => onSelect?.(r.code)} onKeyDown={e => { if (onSelect && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(r.code); } }} className={onSelect ? styles.barButton : undefined}>
          <title>{`${r.name} ${r.code}\n溢价偏离 ${number(r.relative)} pp\n结构性偏离 ${number(r.structural)} pp\n弹性偏离 ${number(r.elastic)} pp`}</title>
          {r.code === selected && <rect x={0} y={y - 19} width={width} height={39} fill="#fff8da" rx={7} />}
          <text x={9} y={y - 1} fill="#3c5260" fontSize="13" fontWeight={r.code === selected ? "700" : "500"}>{r.name.replace("纳指 ETF", "").trim()}</text>
          <text x={9} y={y + 13} fill="#94a1a9" fontSize="10">{r.code}</text>
          {r.structural != null && <rect x={Math.min(x(0), x(r.structural))} y={y - 12} width={Math.max(1, Math.abs(x(r.structural) - x(0)))} height={25} rx={4} fill={r.structural < 0 ? "#b7ddcc" : "#f0c1c1"} />}
          {r.relative != null && r.structural != null && <rect x={Math.min(x(r.structural), x(r.relative))} y={y - 6} width={Math.max(1, Math.abs(x(r.relative) - x(r.structural)))} height={13} rx={3} stroke="#fff" strokeWidth={1.5} fill={(r.elastic ?? 0) < 0 ? "#0b9475" : "#d05c5c"} />}
          {r.relative != null && <circle cx={x(r.relative)} cy={y + .5} r={4} fill="#fff" stroke="#48616d" strokeWidth={1.5} />}
          <text x={width - 16} y={y + 5} textAnchor="end" fill={(r.relative ?? 0) > 0 ? "#c95454" : "#07856d"} fontSize="14" fontWeight="650">{number(r.relative)}</text>
        </g>;
      })}
    </svg>
    <div className={styles.chartLegend}><span><i style={{ background: "#b7ddcc" }} />结构性偏低</span><span><i style={{ background: "#f0c1c1" }} />结构性偏高</span><span><i style={{ background: "#0b9475" }} />弹性偏低</span><span><i style={{ background: "#d05c5c" }} />弹性偏高</span><span>白点：当前偏离</span></div>
  </div>;
}

/** Exact sample quantiles. Native SVG titles and a text detail panel support touch/keyboard. */
export function DistributionBoxes({ rows, horizon }: { rows: { label: string; color: string; stats: BoxSummary }[]; horizon: number }) {
  const [active, setActive] = useState<number | null>(null);
  const values = rows.flatMap(r => [r.stats.q10, r.stats.q90, r.stats.mean]).filter((n): n is number => n != null && Number.isFinite(n));
  const min = Math.min(-.5, ...values), max = Math.max(.5, ...values), padding = Math.max(.3, (max - min) * .12);
  const low = min - padding, high = max + padding;
  const width = 790, height = 330, left = 52, right = 24, top = 24, bottom = 58;
  const plotW = width - left - right, plotH = height - top - bottom;
  const y = (v: number) => top + (high - v) / (high - low) * plotH;
  const x = (i: number) => left + (i + .5) * plotW / rows.length;
  const ticks = Array.from({ length: 5 }, (_, i) => low + i * (high - low) / 4);
  const show = active == null ? null : rows[active];
  return <div className={styles.boxWrap}>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${horizon}个交易日后相对价格收益分布`}>
      {ticks.map((v, i) => <g key={i}><line x1={left} x2={width - right} y1={y(v)} y2={y(v)} stroke="#eaf0f3" /><text x={left - 9} y={y(v) + 4} textAnchor="end" fill="#81909a" fontSize={12}>{v.toFixed(1)}%</text></g>)}
      <line x1={left} x2={width - right} y1={y(0)} y2={y(0)} stroke="#9daeb8" strokeDasharray="4 4" />
      {rows.map((r, i) => {
        const s = r.stats;
        return <g key={r.label} tabIndex={0} role="button" aria-label={`${r.label}，${s.n}个完成样本，均值${number(s.mean)}%，胜率${s.winRate == null ? "未知" : s.winRate.toFixed(0) + "%"}`} onFocus={() => setActive(i)} onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActive(i); } }} className={styles.barButton}>
          <title>{`${r.label}\n完成样本 ${s.n}\n均值 ${number(s.mean)}% · 中位 ${number(s.median)}%\n胜率 ${s.winRate == null ? "—" : s.winRate.toFixed(1) + "%"}\n10%–90% ${number(s.q10)}% / ${number(s.q90)}%`}</title>
          <rect x={x(i) - plotW / rows.length / 2 + 4} y={top} width={plotW / rows.length - 8} height={plotH} rx={7} fill={active === i ? "#eef6f4" : "transparent"} />
          {s.n >= 3 && s.q10 != null && s.q90 != null && s.q25 != null && s.q75 != null && s.median != null && s.mean != null ? <>
            <line x1={x(i)} x2={x(i)} y1={y(s.q10)} y2={y(s.q90)} stroke={r.color} strokeWidth={2} />
            <line x1={x(i) - 12} x2={x(i) + 12} y1={y(s.q10)} y2={y(s.q10)} stroke={r.color} strokeWidth={2} />
            <line x1={x(i) - 12} x2={x(i) + 12} y1={y(s.q90)} y2={y(s.q90)} stroke={r.color} strokeWidth={2} />
            <rect x={x(i) - 24} y={y(s.q75)} width={48} height={Math.max(2, y(s.q25) - y(s.q75))} rx={3} fill={r.color} fillOpacity={.22} stroke={r.color} strokeWidth={1.5} />
            <line x1={x(i) - 24} x2={x(i) + 24} y1={y(s.median)} y2={y(s.median)} stroke={r.color} strokeWidth={3} />
            <path d={`M${x(i)} ${y(s.mean) - 5}l5 5-5 5-5-5Z`} fill={r.color} stroke="white" />
          </> : <text x={x(i)} y={top + plotH / 2} fill="#9ca9b0" fontSize={12} textAnchor="middle">样本不足</text>}
          <text x={x(i)} y={height - 32} textAnchor="middle" fill="#536873" fontSize={12}>{r.label}</text>
          <text x={x(i)} y={height - 14} textAnchor="middle" fill="#91a0a8" fontSize={11}>n = {s.n}</text>
        </g>;
      })}
    </svg>
    <div className={styles.boxDetail} role="status">{show ? <><strong>{show.label} · {horizon} 日</strong><span>均值 {number(show.stats.mean)}%</span><span>中位 {number(show.stats.median)}%</span><span>胜率 {show.stats.winRate == null ? "—" : show.stats.winRate.toFixed(1) + "%"}</span><span>{show.stats.n} 个完成样本</span></> : <span>悬停、点击或用 Tab 键查看每档样本；箱体为 25%–75%，须为 10%–90%，菱形为均值。</span>}</div>
  </div>;
}
