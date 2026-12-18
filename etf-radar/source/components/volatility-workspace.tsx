"use client";

import { archiveMode, dataFetch } from "@/lib/data-client";
import { DATA_UPDATED_EVENT } from "@/lib/update-status";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Activity, BarChart3, ChevronDown, CircleHelp, Download, ExternalLink, Info, RefreshCw, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";
import type { IndexQuote, VolatilityQuoteResponse, VolatilityResponse, VolatilitySeries, VolatilitySymbol } from "@/lib/volatility-data";
import { alignVolatilityPair, runVolatilityBacktest, VOLATILITY_HORIZONS, type BacktestOptions, type VolatilityHorizon, type VolatilityRule } from "@/lib/volatility-analytics";
import PremiumChart, { type ChartDatum } from "./premium-chart";
import VolatilityComparisonChart, { type ComparisonMode } from "./volatility-charts";
import VolatilityOverlay from "./volatility-overlay";
import ValuationWorkspace from "./valuation-workspace";
import styles from "./volatility.module.css";

const PAIRS = {
  spx: { equity: "SPX", fear: "VIX", equityName: "标普 500", fearName: "VIX", threshold: 20, label: "标普 500 与 VIX", subtitle: "大盘价格与标普期权隐含波动率" },
  ndx: { equity: "NDX", fear: "VXN", equityName: "纳斯达克 100", fearName: "VXN", threshold: 25, label: "纳斯达克 100 与 VXN", subtitle: "科技权重指数与纳指期权隐含波动率" },
} as const;
type PairKey = keyof typeof PAIRS;
type Range = "1m" | "3m" | "1y" | "5y" | "10y" | "30y" | "all";
const RANGES: { key: Range; label: string }[] = [{ key: "1m", label: "近 1 月" }, { key: "3m", label: "近 3 月" }, { key: "1y", label: "近 1 年" }, { key: "5y", label: "近 5 年" }, { key: "10y", label: "近 10 年" }, { key: "30y", label: "近 30 年" }, { key: "all", label: "全部" }];
const SYMBOL_ORDER: VolatilitySymbol[] = ["VIX", "SPX", "VXN", "NDX"];
const LABELS: Record<VolatilitySymbol, string> = { VIX: "标普恐慌指数", SPX: "标普 500", VXN: "纳指恐慌指数", NDX: "纳斯达克 100" };
const RULE_LABELS: Record<VolatilityRule, string> = { cross_up: "首次上穿阈值", cross_down: "从高位跌回阈值", peak_pullback: "高位回落并持续降温" };
const HORIZON_LABEL: Record<VolatilityHorizon, string> = { 21: "约 1 个月", 63: "约 3 个月", 126: "约 6 个月", 252: "约 1 年" };
const VIDEO_URL = "https://www.douyin.com/video/7623273111479893349";
const format = (value: number | null | undefined, digits = 2) => value == null || !Number.isFinite(value) ? "—" : value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (value: number | null | undefined, suffix = "%") => value == null || !Number.isFinite(value) ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
const tone = (value: number | null | undefined) => value == null ? styles.muted : value >= 0 ? styles.rise : styles.fall;
function timestamp(value?: string) {
  if (!value) return "等待来源时间";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value} · 日收盘`;
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? value : `${time.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })} 北京时间`;
}
function quoteDay(quote: IndexQuote) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(quote.asOf)) return quote.asOf;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(quote.asOf));
  return `${parts.find(p => p.type === "year")?.value}-${parts.find(p => p.type === "month")?.value}-${parts.find(p => p.type === "day")?.value}`;
}
function latestQuote(prior: IndexQuote | null, incoming: IndexQuote | null): IndexQuote | null {
  if (!incoming || !Number.isFinite(incoming.value) || incoming.value <= 0 || !Number.isFinite(Date.parse(incoming.asOf))) return prior;
  if (!prior) return incoming;
  const a = quoteDay(prior), b = quoteDay(incoming);
  if (b !== a) return b > a ? incoming : prior;
  const priorDaily = prior.asOf.length === 10, nextDaily = incoming.asOf.length === 10;
  if (priorDaily && !nextDaily) return prior;
  if (nextDaily) return incoming;
  return Date.parse(incoming.asOf) >= Date.parse(prior.asOf) ? incoming : prior;
}
function mergePayload(prior: VolatilityResponse | null, next: VolatilityResponse): VolatilityResponse {
  const series = SYMBOL_ORDER.flatMap(symbol => {
    const current = next.series.find(s => s.symbol === symbol), old = prior?.series.find(s => s.symbol === symbol);
    if (!current) return old ? [old] : [];
    if (old && (!current.history.length || (old.coverage.end && current.coverage.end && current.coverage.end < old.coverage.end))) return [{ ...old, quote: latestQuote(old.quote, current.quote), warnings: [...new Set([...old.warnings, ...current.warnings, "本轮历史较旧或未更新，保留上次有日期的记录。"])] }];
    if (old?.history.length) {
      const history = [...new Map([...old.history, ...current.history].map(row => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date));
      return [{ ...current, history, coverage: { start: history[0]?.date ?? null, end: history.at(-1)?.date ?? null, count: history.length }, sources: [...new Map([...old.sources, ...current.sources].map(source => [source.url, source])).values()], quote: latestQuote(old.quote, current.quote) }];
    }
    return [{ ...current, quote: current.quote }];
  });
  return { ...next, series };
}
function Panel({ title, subtitle, action, children, id }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; id?: string }) {
  return <section className={styles.panel} id={id}><div className={styles.panelHeader}><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>;
}
function Select({ label, name, value, onChange, children }: { label: string; name?: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return <label className={styles.field}><span>{label}</span><span className={styles.selectWrap}><select name={name} value={value} onChange={e => onChange(e.currentTarget.value)}>{children}</select><ChevronDown size={15} /></span></label>;
}
function Stat({ label, value, caption, unit }: { label: string; value: string; caption: string; unit?: string }) {
  return <div className={styles.stat}><span>{label}</span><strong>{value}<small>{unit}</small></strong><p>{caption}</p></div>;
}
function downloadCSV(filename: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const blob = new Blob(["\uFEFF" + [header, ...rows].map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function rangeStart(end: string | null, range: Range) {
  if (!end || range === "all") return undefined;
  const date = new Date(`${end}T00:00:00Z`);
  if (range.endsWith("m")) date.setUTCMonth(date.getUTCMonth() - Number(range.slice(0, -1)));
  else date.setUTCFullYear(date.getUTCFullYear() - Number(range.slice(0, -1)));
  return date.toISOString().slice(0, 10);
}
function QuoteCard({ symbol, series }: { symbol: VolatilitySymbol; series?: VolatilitySeries }) {
  const quote = series?.quote;
  const latest = series?.history.at(-1);
  const value = quote?.value ?? latest?.close;
  const market = quote ? ({ regular: "美股交易时段", pre: "盘前时段", post: "盘后时段", closed: "已收盘时段", unknown: "时段未核实" })[quote.marketState] : "历史归档";
  return <article className={`${styles.quoteCard} ${symbol === "VIX" || symbol === "VXN" ? styles.fearCard : ""}`}><div className={styles.quoteHead}><span>{LABELS[symbol]}</span><b>{symbol}</b></div><div className={styles.quoteValue}>{format(value)}</div><span className={`${styles.quoteChange} ${tone(quote?.changePct)}`}>{signed(quote?.changePct)} <small>较前收盘</small></span><div className={styles.quoteSource}><span>{timestamp(quote?.asOf ?? latest?.date)}</span><span>{quote?.delayLabel ?? "日收盘归档 · 非盘中报价"}</span><span>{archiveMode && "归档记录时段："}{market}{quote?.source && <> · <a href={quote.sourceUrl} target="_blank" rel="noreferrer">来源</a></>}</span></div></article>;
}

export default function VolatilityWorkspace({ showValuation, onNavigate }: { showValuation: boolean; onNavigate: (view: string) => void }) {
  const [data, setData] = useState<VolatilityResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [quoteNotice, setQuoteNotice] = useState("");
  const [isArchive, setIsArchive] = useState(true);
  const [quoteFetchedAt, setQuoteFetchedAt] = useState<string>();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [pairKey, setPairKey] = useState<PairKey>("spx");
  const [range, setRange] = useState<Range>("1y");
  const [mode, setMode] = useState<ComparisonMode>("level");
  const [focusDate, setFocusDate] = useState<string>();
  const [curveMode, setCurveMode] = useState<"net" | "drawdown">("net");
  const [eventPage, setEventPage] = useState(0);
  const [tableMode, setTableMode] = useState<"events" | "trades" | "years">("events");
  const [exportNotice, setExportNotice] = useState("");
  const [formError, setFormError] = useState("");
  const defaults = { rule: "peak_pullback" as VolatilityRule, threshold: 20, holdingDays: 63 as VolatilityHorizon, costBps: 10, cooldownDays: 20, peakLookback: 20, pullbackPct: 20, declineDays: 2, years: 30 };
  const [draft, setDraft] = useState(defaults);
  const [parameters, setParameters] = useState(defaults);
  const request = useRef(false), quoteRequest = useRef(false), lastFullAttempt = useRef(0);

  const loadFull = useCallback(async () => {
    if (request.current) return;
    request.current = true; lastFullAttempt.current = Date.now(); setLoading(true);
    try {
      const response = await dataFetch("/api/volatility", { signal: AbortSignal.timeout(110000) });
      if (!response.ok) throw new Error("指数接口暂未返回完整数据");
      const next = await response.json() as VolatilityResponse;
      if (!Array.isArray(next.series) || !next.series.some(s => s.history?.length > 1)) throw new Error("没有可用日线");
      setData(prior => mergePayload(prior, next)); setIsArchive(!!next.stale);
      setNotice(next.errors?.length ? "部分来源尚未更新。已有记录保留原始日期，请核对每项指数的行情与历史截止时间。" : "");
    } catch { setNotice(archiveMode ? "本次指数归档读取未成功，保留已有记录及原始来源日期。" : "在线历史暂未更新，当前保留有来源日期的真实归档；最新报价会独立尝试刷新。"); }
    finally { request.current = false; setLoading(false); }
  }, []);
  const loadQuotes = useCallback(async () => {
    if (quoteRequest.current) return;
    quoteRequest.current = true; setQuoteLoading(true);
    try {
      const response = await dataFetch("/api/volatility?view=quotes", { signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error("报价接口暂不可用");
      const next = await response.json() as VolatilityQuoteResponse;
      if (!Array.isArray(next.quotes) || !next.quotes.length) throw new Error("暂无有效报价");
      setData(prior => prior ? { ...prior, series: prior.series.map(series => ({ ...series, quote: latestQuote(series.quote, next.quotes.find(q => q.symbol === series.symbol) ?? null) })) } : prior);
      setQuoteFetchedAt(next.fetchedAt);
      setQuoteNotice(next.errors?.length ? "部分指数报价尚未更新，保留较新的已知记录；请分别查看四张行情卡的来源时间。" : "");
    } catch { setQuoteNotice(archiveMode ? "本次报价归档读取未成功，继续显示有来源时间的已有记录。" : "本轮报价刷新未成功，继续显示有来源时间的既有记录。"); }
    finally { quoteRequest.current = false; setQuoteLoading(false); }
  }, []);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const response = await dataFetch("/data/volatility.json");
        if (response.ok) {
          const archive = await response.json() as VolatilityResponse;
          if (mounted && Array.isArray(archive.series)) setData(prior => prior ?? archive);
        }
      } catch { /* The live route remains available without the packaged archive. */ }
      if (mounted) { void loadFull(); void loadQuotes(); }
    })();
    return () => { mounted = false; };
  }, [loadFull, loadQuotes]);
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => { if (!document.hidden) void loadQuotes(); }, 60000);
    const historyTimer = setInterval(() => { if (!document.hidden) void loadFull(); }, 15 * 60000);
    const onVisible = () => { if (!document.hidden) { void loadQuotes(); if (Date.now() - lastFullAttempt.current >= 15 * 60000) void loadFull(); } };
    document.addEventListener("visibilitychange", onVisible);
    const onPublished = () => { void loadQuotes(); void loadFull(); };
    if (archiveMode) window.addEventListener(DATA_UPDATED_EVENT, onPublished);
    return () => { clearInterval(timer); clearInterval(historyTimer); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener(DATA_UPDATED_EVENT, onPublished); };
  }, [autoRefresh, loadQuotes, loadFull]);
  useEffect(() => { if (!exportNotice) return; const timer = setTimeout(() => setExportNotice(""), 6000); return () => clearTimeout(timer); }, [exportNotice]);

  const pair = PAIRS[pairKey];
  const seriesMap = useMemo(() => new Map(data?.series.map(s => [s.symbol, s]) ?? []), [data?.series]);
  const equityRows = seriesMap.get(pair.equity)?.history ?? [];
  const fearRows = seriesMap.get(pair.fear)?.history ?? [];
  const completePair = useMemo(() => alignVolatilityPair(fearRows, equityRows, { years: 100 }), [fearRows, equityRows]);
  const chartModel = useMemo(() => alignVolatilityPair(fearRows, equityRows, { startDate: rangeStart(completePair.coverage.end, range), years: range === "all" ? 100 : undefined }), [fearRows, equityRows, range, completePair.coverage.end]);
  const researchModel = useMemo(() => alignVolatilityPair(fearRows, equityRows, { years: parameters.years || 100 }), [fearRows, equityRows, parameters.years]);
  const backtest = useMemo(() => runVolatilityBacktest(researchModel, parameters as BacktestOptions), [researchModel, parameters]);
  const latestPoint = completePair.points.at(-1);
  const curveData = useMemo(() => backtest.equityCurve.map(p => ({ date: p.date, strategy: curveMode === "net" ? p.strategy : p.strategyDrawdown, benchmark: curveMode === "net" ? p.benchmark : p.benchmarkDrawdown })) as ChartDatum[], [backtest.equityCurve, curveMode]);
  const orderedEvents = useMemo(() => [...backtest.events].reverse(), [backtest.events]);
  const orderedTrades = useMemo(() => [...backtest.trades].reverse(), [backtest.trades]);
  const records = tableMode === "events" ? orderedEvents.length : tableMode === "trades" ? orderedTrades.length : backtest.annualReturns.length;
  const pages = Math.max(1, Math.ceil(records / 15));
  const safePage = Math.min(eventPage, pages - 1);
  const needsShortHistoryLabel = parameters.years === 30 && !researchModel.coverage.fullRequestedHistory;
  const selectedForward = backtest.forwardStats[parameters.holdingDays];

  const changePair = (key: PairKey) => {
    setPairKey(key); setEventPage(0); setFocusDate(undefined); setFormError("");
    setDraft(prev => ({ ...prev, threshold: PAIRS[key].threshold }));
    setParameters(prev => ({ ...prev, threshold: PAIRS[key].threshold }));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = { rule: String(values.get("rule")) as VolatilityRule, threshold: Number(values.get("threshold")), holdingDays: Number(values.get("holdingDays")) as VolatilityHorizon, costBps: Number(values.get("costBps")), cooldownDays: Number(values.get("cooldownDays")), years: Number(values.get("years")), peakLookback: Number(values.get("peakLookback") ?? draft.peakLookback), pullbackPct: Number(values.get("pullbackPct") ?? draft.pullbackPct), declineDays: Number(values.get("declineDays") ?? draft.declineDays) };
    if (!Object.hasOwn(RULE_LABELS, next.rule) || !(next.threshold > 0 && next.threshold <= 200) || !VOLATILITY_HORIZONS.includes(next.holdingDays) || !(next.costBps >= 0 && next.costBps <= 1000) || !Number.isInteger(next.cooldownDays) || next.cooldownDays < 0 || next.cooldownDays > 252 || ![5, 10, 20, 30, 0].includes(next.years) || !Number.isInteger(next.peakLookback) || next.peakLookback < 5 || next.peakLookback > 252 || !(next.pullbackPct >= 0.1 && next.pullbackPct <= 99.9) || !Number.isInteger(next.declineDays) || next.declineDays < 1 || next.declineDays > 10) {
      setFormError("请检查参数：阈值 0–200，成本 0–1000bp，冷却 0–252 日；高点窗口 5–252 日、回落幅度 0.1–99.9%、连续降温 1–10 日。"); return;
    }
    setDraft(next); setParameters(next); setEventPage(0); setFormError("");
  };
  const showEvent = (date: string) => { setRange("all"); setFocusDate(date); document.getElementById("volatility-comparison")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const exportHistory = () => {
    downloadCSV(`${pair.fear}-${pair.equity}-history.csv`, ["date", "equity_index", "equity_close", "volatility_index", "volatility_close", "equity_drawdown_pct", "rolling_correlation_63", "history_fetched_at"], completePair.points.map(p => [p.date, pair.equity, p.equityClose, pair.fear, p.volatilityClose, p.equityDrawdown, p.rollingCorrelation, data?.fetchedAt]));
    setExportNotice(`已导出 ${completePair.points.length.toLocaleString()} 条共同日期的真实历史记录。`);
  };
  const exportEvents = () => {
    const options = backtest.options;
    downloadCSV(`${pair.fear}-${parameters.rule}-events.csv`, ["signal_date", "rule", "threshold", "signal_level", "entry_date", "entry_price", "cost_bps", "requested_years", "peak_lookback", "pullback_pct", "decline_days", "cooldown_days", "holding_days", "actual_start", "actual_end", "history_fetched_at", "net_21d_pct", "net_63d_pct", "net_126d_pct", "net_252d_pct"], backtest.events.map(e => [e.signalDate, e.rule, options.threshold, e.signalLevel, e.entryDate, e.entryPrice, options.costBps, parameters.years || "all", options.peakLookback, options.pullbackPct, options.declineDays, options.cooldownDays, options.holdingDays, researchModel.coverage.start, researchModel.coverage.end, data?.fetchedAt, ...VOLATILITY_HORIZONS.map(h => e.forward[h]?.net)]));
    setExportNotice(`已导出 ${backtest.events.length} 个历史事件，未完成窗口保留为空。`);
  };

  const navigation = <nav className={styles.moduleNav} aria-label="恐慌指数与回测栏目">
    <button aria-current={!showValuation ? "page" : undefined} onClick={() => onNavigate("volatility")}>恐慌指数与回测</button>
    <button aria-current={showValuation ? "page" : undefined} onClick={() => onNavigate("valuation")}>指数估值与市盈率</button>
  </nav>;
  if (showValuation) return <>{navigation}<ValuationWorkspace series={data?.series ?? []} autoRefresh={autoRefresh} /></>;
  return <div className={styles.root}>
    {navigation}
    <div className={styles.header}><div><div className={styles.eyebrow}>VOLATILITY & MARKET HISTORY</div><h2>恐慌与行情，放在一起看。</h2><p>VIX × 标普 500 · VXN × 纳斯达克 100 · 长期历史与规则回测</p></div><div className={styles.actions}><button className={styles.button} onClick={exportHistory} disabled={!completePair.points.length}><Download size={16} />导出历史</button><button className={styles.primaryButton} onClick={() => { void loadFull(); void loadQuotes(); }} disabled={loading || quoteLoading}><RefreshCw size={16} className={loading || quoteLoading ? styles.spin : ""} />{loading || quoteLoading ? "正在读取" : archiveMode ? "检查最新数据" : "刷新数据"}</button></div></div>
    <div className={styles.quoteGrid}>{SYMBOL_ORDER.map(symbol => <QuoteCard key={symbol} symbol={symbol} series={seriesMap.get(symbol)} />)}</div>
    <div className={styles.liveMeta}><span className={styles.tag}>{archiveMode ? "指数定时快照" : isArchive ? "真实归档 + 独立报价" : "公开指数数据"}</span><span>历史获取 {timestamp(data?.fetchedAt)}</span>{quoteFetchedAt && <span>{archiveMode ? "报价快照获取" : "报价请求"} {timestamp(quoteFetchedAt)}</span>}<label><input type="checkbox" checked={autoRefresh} onChange={e => setAutoRefresh(e.currentTarget.checked)} />{archiveMode ? "页面可见时每 60 秒检查已发布数据" : "页面可见时每 60 秒更新报价"}</label></div>
    {notice && <div role="status" className={styles.notice}><Info size={16} /><span>{notice}</span></div>}
    {quoteNotice && <div role="status" className={styles.notice}><Info size={16} /><span>{quoteNotice}</span></div>}
    {exportNotice && <div role="status" className={`${styles.notice} ${styles.neutralNotice}`}><Download size={16} /><span>{exportNotice}</span></div>}
    <div className={`${styles.notice} ${styles.neutralNotice}`}><Info size={16} /><span>{archiveMode ? "顶部卡片读取后台定时采集后发布的报价快照；日线与历史回测按收盘更新，分别保留来源日期。页面每 60 秒检查新发布数据，后台采集状态见页面顶部；历史统计以图表实际截止日为准。" : "顶部报价与已完成日线分开显示。页面可见时，报价每 60 秒更新，历史每 15 分钟检查一次；服务器历史缓存最长 1 小时，上游日线按收盘更新。自动刷新不等于交易所逐笔实时行情，盘中报价不会写入历史回测。"}</span></div>
    <div className={styles.pairTabs} role="tablist" aria-label="恐慌指数与股票指数配对">{(Object.keys(PAIRS) as PairKey[]).map(key => <button key={key} role="tab" aria-selected={pairKey === key} className={pairKey === key ? styles.selectedPair : ""} onClick={() => changePair(key)}><span className={styles.pairIcon}>{key === "spx" ? "S" : "N"}</span><span><strong>{PAIRS[key].label}</strong><small>{PAIRS[key].subtitle}</small></span></button>)}</div>
    <div id="volatility-comparison"><Panel title={`${pair.equityName} 与 ${pair.fearName} 趋势对照`} subtitle="先观察价格与恐慌水平如何一起变化，再检验信号是否有历史解释力。">
      <div className={styles.toolbar}><div className={styles.segmented} aria-label="对照图显示方式">{([{ key: "level", label: "原始点位 · 双轴" }, { key: "normalized", label: "共同基期 100" }, { key: "drawdown", label: "指数回撤与恐慌" }] as { key: ComparisonMode; label: string }[]).map(item => <button key={item.key} aria-pressed={mode === item.key} className={mode === item.key ? styles.selected : ""} onClick={() => setMode(item.key)}>{item.label}</button>)}</div><div className={styles.segmented} aria-label="对照图历史范围">{RANGES.map(item => <button key={item.key} aria-pressed={range === item.key} className={range === item.key ? styles.selected : ""} onClick={() => { setRange(item.key); setFocusDate(undefined); }}>{item.label}</button>)}</div></div>
      <div className={styles.coverage}><strong>{chartModel.coverage.start ?? "等待历史"} 至 {chartModel.coverage.end ?? "—"}</strong><span>{chartModel.coverage.count.toLocaleString()} 个共同交易日</span><span>实际 {format(chartModel.coverage.years, 1)} 年</span>{pairKey === "ndx" && <span className={styles.partial}>VXN 历史较短，30 年选项只展示真实可用区间</span>}</div>
      <VolatilityComparisonChart points={chartModel.points} equityName={pair.equityName} volatilityName={pair.fearName} threshold={parameters.threshold} mode={mode} focusDate={focusDate} markers={backtest.events} />
      <div className={styles.statsRow}><Stat label="指数区间涨跌" value={format(chartModel.stats.equityReturn)} unit="%" caption="价格指数，未计股息再投资" /><Stat label="指数区间最大回撤" value={format(chartModel.stats.equityMaxDrawdown)} unit="%" caption="从所选历史区间内的前高计算" /><Stat label={`${pair.fearName} 区间高点`} value={format(chartModel.stats.volatilityMax)} caption={`区间低点 ${format(chartModel.stats.volatilityMin)}`} /><Stat label="日变化相关系数" value={format(chartModel.stats.correlation, 3)} caption="指数日收益与恐慌值日变化；并非领先性" /></div>
      <p className={styles.footnote}>图表仅对齐双方都有有效记录的日期，不用前值填补缺失记录。双轴各有刻度，线条相交不表示买卖信号；回撤以所选图表区间为起点，缩放滑块只改变可见范围。</p>
    </Panel></div>

    <VolatilityOverlay series={data?.series ?? []} />

    <Panel title="视频里的三个观察角度" subtitle="把“上涨速度、见顶回落、底部抬高”变成可以核对的历史读数。" action={<a href={VIDEO_URL} target="_blank" rel="noreferrer" className={styles.button}><ExternalLink size={15} />查看参考视频</a>}>
      <div className={styles.statsRow} style={{ gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", paddingTop: 0, borderTop: 0 }}><Stat label="上涨是否正在加速" value={signed(latestPoint?.volatilityChange5Pct)} caption={`近 5 个交易日变化；斜率变化 ${signed(latestPoint?.volatilityAcceleration5, " 点/日")}`} /><Stat label="高位是否开始降温" value={format(latestPoint?.retreat20Pct)} unit="%" caption={`相对过去 20 日高点回落；连续两日下降 ${latestPoint?.decliningCloses2 == null ? "未知" : latestPoint.decliningCloses2 ? "是" : "否"}`} /><Stat label="恐慌底部是否抬高" value={signed(latestPoint?.floor20ChangePct)} caption="最近 20 日低点相对再前 20 日低点的变化" /></div>
      <p className={styles.footnote}>读数截至共同历史末日 {completePair.coverage.end ?? "—"}。视频给出的是定性观察思路；这里的 5 日、20 日窗口，以及下方回落幅度和确认天数，是本站可调整的研究设定，不是作者披露的固定交易参数。恐慌指标也不保证领先于股市。</p>
    </Panel>

    <Panel title="历史回测 · 检验规则，而不是猜买点" subtitle="用同一组历史价格比较不同触发方法。默认申请最近 30 年，所有结果只使用实际可得数据。">
      <div className={styles.backtestIntro}><div className={styles.logic}><h4>信号确认与入场分开</h4><p>先用当日恐慌指数的<b>收盘</b>确认信号，最早在<b>下一个有效股票指数交易日收盘</b>入场，持有设定天数。不能用收盘信号倒买当天价格。</p></div><div className={styles.logic}><h4>事件研究与资金曲线分开</h4><p>事件表研究各次信号之后的表现；策略曲线<b>同一时间只持有一笔</b>，持仓期间不叠加信号。空仓资金收益设为零。</p></div></div>
      <form className={styles.form} onSubmit={submit}>
        <Select label="触发规则" name="rule" value={draft.rule} onChange={value => setDraft(p => ({ ...p, rule: value as VolatilityRule }))}>{(Object.keys(RULE_LABELS) as VolatilityRule[]).map(rule => <option key={rule} value={rule}>{RULE_LABELS[rule]}</option>)}</Select>
        <label className={styles.field}><span>{pair.fearName} 观察阈值</span><input name="threshold" type="number" min="0.1" max="200" step="0.1" value={draft.threshold} onChange={e => setDraft(p => ({ ...p, threshold: Number(e.target.value) }))} /></label>
        <Select label="研究历史范围" name="years" value={String(draft.years)} onChange={value => setDraft(p => ({ ...p, years: Number(value) }))}><option value="5">最近 5 年</option><option value="10">最近 10 年</option><option value="20">最近 20 年</option><option value="30">最近 30 年</option><option value="0">全部可用历史</option></Select>
        <Select label="固定持有期" name="holdingDays" value={String(draft.holdingDays)} onChange={value => setDraft(p => ({ ...p, holdingDays: Number(value) as VolatilityHorizon }))}>{VOLATILITY_HORIZONS.map(h => <option key={h} value={h}>{h} 个交易日 · {HORIZON_LABEL[h]}</option>)}</Select>
        <label className={styles.field}><span>一次买卖总成本（bp）</span><input name="costBps" type="number" min="0" max="1000" step="1" value={draft.costBps} onChange={e => setDraft(p => ({ ...p, costBps: Number(e.target.value) }))} /></label>
        <label className={styles.field}><span>事件间隔（交易日）</span><input name="cooldownDays" type="number" min="0" max="252" step="1" value={draft.cooldownDays} onChange={e => setDraft(p => ({ ...p, cooldownDays: Number(e.target.value) }))} /></label>
        {draft.rule === "peak_pullback" && <><label className={styles.field}><span>前高观察窗口（交易日）</span><input name="peakLookback" type="number" min="5" max="252" step="1" value={draft.peakLookback} onChange={e => setDraft(p => ({ ...p, peakLookback: Number(e.target.value) }))} /></label><label className={styles.field}><span>从窗口高点回落至少（%）</span><input name="pullbackPct" type="number" min="0.1" max="99.9" step="0.1" value={draft.pullbackPct} onChange={e => setDraft(p => ({ ...p, pullbackPct: Number(e.target.value) }))} /></label><label className={styles.field}><span>连续降温确认（交易日）</span><input name="declineDays" type="number" min="1" max="10" step="1" value={draft.declineDays} onChange={e => setDraft(p => ({ ...p, declineDays: Number(e.target.value) }))} /></label></>}
        <button className={styles.primaryButton} type="submit" disabled={!researchModel.points.length}><BarChart3 size={16} />重新回测</button>
      </form>
      {formError && <div className={styles.error} role="alert">{formError}</div>}
      <div className={styles.coverage}><strong>实际回测 {backtest.summary.startDate ?? "—"} 至 {backtest.summary.endDate ?? "—"}</strong><span>{format(backtest.summary.years, 1)} 年 · {researchModel.coverage.count.toLocaleString()} 个共同观测</span>{needsShortHistoryLabel && <span className={styles.partial}>可用历史不足完整 30 年，未补造早期数据</span>}</div>
      <p className={styles.footnote}>当前规则：{RULE_LABELS[parameters.rule]}。{parameters.rule === "peak_pullback" ? `过去 ${parameters.peakLookback} 个交易日高点至少达到 ${parameters.threshold}，从该高点回落不少于 ${parameters.pullbackPct}%，并连续 ${parameters.declineDays} 日降低。` : parameters.rule === "cross_up" ? `前日不高于 ${parameters.threshold}，当日收盘高于 ${parameters.threshold}。` : `前日高于 ${parameters.threshold}，当日收盘回到 ${parameters.threshold} 或以下。`} 每次信号间隔至少 {parameters.cooldownDays} 个交易日；持有 {parameters.holdingDays} 日，一次预扣 {parameters.costBps}bp 总成本。仅首个满足条件的观察日触发。</p>
      {!researchModel.points.length ? <div className={styles.empty}>历史数据准备完成后，将显示信号、样本统计和策略曲线。</div> : <>
        <div className={styles.summaryBanner}><div><h4>{pair.fearName} · {RULE_LABELS[parameters.rule]}</h4><p>{backtest.events.length} 个信号 · {backtest.summary.closedTrades} 笔已完成策略交易 · {backtest.summary.openTrades} 笔未到期持仓</p></div><strong>{signed(backtest.summary.strategyReturn)}</strong><span>策略累计收益 · 已扣设定成本</span></div>
        <div className={styles.statsRow}><Stat label="策略年化收益" value={format(backtest.summary.strategyCagr)} unit="%" caption={`买入持有年化 ${format(backtest.summary.benchmarkCagr)}%`} /><Stat label="策略最大回撤" value={format(backtest.summary.strategyMaxDrawdown)} unit="%" caption={`买入持有回撤 ${format(backtest.summary.benchmarkMaxDrawdown)}%`} /><Stat label="持仓时间占比" value={format(backtest.summary.exposurePct, 1)} unit="%" caption="其余时间空仓，现金收益设为零" /><Stat label={`${parameters.holdingDays} 日事件正收益比例`} value={format(selectedForward.winRate, 1)} unit="%" caption={`${selectedForward.n} 个完成窗口；事件可能重叠`} /></div>
        <div className={styles.sectionHeading}><h4>{curveMode === "net" ? "策略与买入持有 · 资金曲线" : "策略与买入持有 · 回撤对照"}</h4><div className={styles.segmented}><button className={curveMode === "net" ? styles.selected : ""} aria-pressed={curveMode === "net"} onClick={() => setCurveMode("net")}>基期 100</button><button className={curveMode === "drawdown" ? styles.selected : ""} aria-pressed={curveMode === "drawdown"} onClick={() => setCurveMode("drawdown")}>最大回撤路径</button></div></div>
        <PremiumChart data={curveData} series={[{ key: "strategy", label: "信号策略", color: "#078572" }, { key: "benchmark", label: `${pair.equityName} 买入持有`, color: "#8ba0b5", dashed: true }]} unit={curveMode === "net" ? "" : "%"} height={320} showBrush title={`${pair.fearName} 策略与买入持有${curveMode === "net" ? "资金" : "回撤"}曲线`} />
        <div className={styles.legend}><span><i className={styles.equityDot} />信号策略</span><span><i style={{ background: "#8ba0b5", width: 8, height: 8, display: "inline-block", borderRadius: 2 }} />{pair.equityName} 买入持有</span></div>
        <p className={styles.footnote}>资金曲线从同一天的 100 开始，策略未持仓时保持现金。股票指数采用价格指数，未包含股息再投资；VIX / VXN 是信号输入，本身不是这里买卖的标的。</p>
        <div className={styles.sectionHeading}><h4>信号之后的表现 · 多个持有窗口</h4><span>收益已扣一次设定成本</span></div>
        <div className={styles.tableWrap}><table><thead><tr><th>持有窗口</th><th>完成样本</th><th>平均收益</th><th>中位收益</th><th>正收益比例</th><th>10% / 90% 分位</th><th>同期任意日均值</th></tr></thead><tbody>{VOLATILITY_HORIZONS.map(h => { const stats = backtest.forwardStats[h]; return <tr key={h}><td><strong>{h} 个交易日</strong><small>{HORIZON_LABEL[h]}</small></td><td>{stats.n}</td><td className={tone(stats.mean)}>{signed(stats.mean)}</td><td className={tone(stats.median)}>{signed(stats.median)}</td><td>{format(stats.winRate, 1)}%</td><td>{signed(stats.q10)} / {signed(stats.q90)}</td><td>{signed(backtest.unconditionalStats[h].mean)}<small>n={backtest.unconditionalStats[h].n}</small></td></tr>; })}</tbody></table></div>
        <p className={styles.footnote}>“同期任意日”使用同一历史区间、入场时点和成本，帮助识别市场长期上涨本身的影响。不同事件窗口可能重叠，均值与胜率不能当作未来成功概率；未走完的窗口不计入完成样本。</p>
        <div className={styles.sectionHeading}><h4>历史记录 · 可逐次核对</h4><button className={styles.button} onClick={exportEvents} disabled={!backtest.events.length}><Download size={15} />导出事件</button></div>
        <div className={styles.tableControls}><div className={styles.segmented}>{([{ key: "events", label: "信号事件" }, { key: "trades", label: "实际策略交易" }, { key: "years", label: "分年度表现" }] as const).map(item => <button key={item.key} aria-pressed={tableMode === item.key} className={tableMode === item.key ? styles.selected : ""} onClick={() => { setTableMode(item.key); setEventPage(0); }}>{item.label}</button>)}</div><span>{records} 条记录{tableMode === "events" ? " · 点击一行定位到对照图" : ""}</span></div>
        <div className={styles.tableWrap}>{tableMode === "events" ? <table><thead><tr><th>信号日</th><th>{pair.fearName} 收盘</th><th>次日入场</th><th>21 日收益</th><th>63 日收益</th><th>126 日收益</th><th>252 日收益</th></tr></thead><tbody>{orderedEvents.slice(safePage * 15, (safePage + 1) * 15).map(event => <tr key={event.signalDate} className={styles.clickRow} tabIndex={0} aria-label={`查看 ${event.signalDate} 信号在曲线中的位置`} onClick={() => showEvent(event.signalDate)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showEvent(event.signalDate); } }}><td><strong>{event.signalDate}</strong><small>{RULE_LABELS[event.rule]}</small></td><td>{format(event.signalLevel)}</td><td>{event.entryDate ?? "等待下一交易日"}<small>{event.entryPrice == null ? "" : `${pair.equityName} ${format(event.entryPrice)}`}</small></td>{VOLATILITY_HORIZONS.map(h => <td key={h} className={tone(event.forward[h]?.net)}>{signed(event.forward[h]?.net)}<small>{event.forward[h]?.exitDate ?? "窗口未完成"}</small></td>)}</tr>)}{!orderedEvents.length && <tr><td colSpan={7}>当前参数没有触发事件。可调整阈值或扩大研究历史。</td></tr>}</tbody></table> : tableMode === "trades" ? <table><thead><tr><th>信号日</th><th>入场日期</th><th>离场日期</th><th>入场价格</th><th>离场 / 末日价格</th><th>扣费收益</th><th>状态</th></tr></thead><tbody>{orderedTrades.slice(safePage * 15, (safePage + 1) * 15).map(trade => <tr key={trade.entryDate}><td>{trade.signalDate}</td><td>{trade.entryDate}</td><td>{trade.exitDate ?? "尚未到期"}</td><td>{format(trade.entryPrice)}</td><td>{format(trade.exitPrice ?? trade.markPrice)}<small>{trade.markDate}</small></td><td className={tone(trade.net)}>{signed(trade.net)}</td><td>{trade.status === "closed" ? "已完成" : "按末日市值计价"}</td></tr>)}{!orderedTrades.length && <tr><td colSpan={7}>没有可执行的历史入场记录。</td></tr>}</tbody></table> : <table><thead><tr><th>年度</th><th>信号策略收益</th><th>买入持有收益</th><th>策略相对差额</th><th>计算起点</th><th>计算终点</th></tr></thead><tbody>{[...backtest.annualReturns].reverse().slice(safePage * 15, (safePage + 1) * 15).map(row => <tr key={row.year}><td><strong>{row.year}</strong>{row.partial && <small>非完整年度</small>}</td><td className={tone(row.strategy)}>{signed(row.strategy)}</td><td className={tone(row.benchmark)}>{signed(row.benchmark)}</td><td>{signed(row.strategy - row.benchmark, "pp")}</td><td>{row.startDate}</td><td>{row.endDate}</td></tr>)}</tbody></table>}</div>
        {pages > 1 && <div className={styles.tableControls}><span>第 {safePage + 1} / {pages} 页 · 每页 15 条</span><div><button className={styles.smallButton} disabled={safePage === 0} onClick={() => setEventPage(p => Math.max(0, p - 1))}>上一页</button><button className={styles.smallButton} disabled={safePage >= pages - 1} onClick={() => setEventPage(p => Math.min(pages - 1, p + 1))}>下一页</button></div></div>}
      </>}
      <details className={styles.methodDetails}><summary><CircleHelp size={16} />计算方法与回测边界<ChevronDown size={15} /></summary><div>{[...new Set([...researchModel.warnings, ...backtest.warnings])].map(text => <p key={text}>{text}</p>)}<p>相关性只描述同期共同变化，不能证明谁领先或存在因果关系。每次修改参数都可能增加事后挑选偏差；不把历史最优参数当成未来承诺。</p></div></details>
    </Panel>

    <Panel id="volatility-methods" title="数据来源与实际历史覆盖" subtitle="原始来源、行情时间和回测范围都保留，方便复核与导出。">
      <div className={styles.sourcesGrid}>{SYMBOL_ORDER.map(symbol => { const series = seriesMap.get(symbol); return <div key={symbol} className={styles.sourceItem}><h4>{LABELS[symbol]} · {symbol}</h4><p>{series?.coverage.start ?? "等待历史"} 至 {series?.coverage.end ?? "—"} · {series?.coverage.count.toLocaleString() ?? 0} 条日线</p>{series?.historyFetchedAt && <p>历史获取 {timestamp(series.historyFetchedAt)}</p>}{series?.sources.map(source => <a href={source.url} target="_blank" rel="noreferrer" key={source.url}>{source.name}</a>)}{series?.warnings.map(warning => <small key={warning}>{warning}</small>)}</div>; })}</div>
      <p className={styles.footnote}>VXN 的可核实历史短于 30 年，相关配对与回测按真实起点开始。数据来源可能修订历史值或暂时不可用；刷新时优先保留较新且有来源时间的记录，不用 ETF、期货或模拟值冒充上述四个指数。</p>
    </Panel>
    <div className={styles.footer}><span><ShieldCheck size={15} />来源可核对 · 观察日与成交日分开</span><span>研究工具，不执行证券交易。</span></div>
  </div>;
}
