"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, BarChart3, Bell, Check, ChevronDown, CircleHelp, Database, Download, ExternalLink, FileUp, Info, LayoutDashboard, Menu, Radar, RefreshCw, Repeat2, Search, Settings2, ShieldCheck, SlidersHorizontal, Star, TrendingUp, X } from "lucide-react";
import DecisionWorkspace from "@/components/decision-workspace";
import DataUpdateStatus from "@/components/update-status";
import { DATA_UPDATED_EVENT } from "@/lib/update-status";
import VolatilityWorkspace from "@/components/volatility-workspace";
import type { Quote } from "@/lib/market-data";
import PremiumChart, { MiniSparkline, type ChartDatum, type ChartSeries } from "@/components/premium-chart";
import { FUNDS, analyzeRows, demoRows, median, parseCsv, percentile, toCsv, type AnalyzedPoint, type Market, type Observation } from "@/lib/analytics";

import { archiveMode, archiveNotice, dataFetch } from "@/lib/data-client";

type Mode = "live" | "demo" | "import";
type Metric = "premium" | "relative" | "structural" | "elastic";
type HistoryResponse = { rows: Observation[]; fetchedAt: string; errors?: string[]; coverage?: Record<string, { start: string; end: string; count: number }>; snapshot?: boolean; stale?: boolean; source?: { name: string; url: string }[] };
type QuoteResponse = { quotes: Quote[]; fetchedAt: string; errors?: string[]; snapshot?: boolean; stale?: boolean };
const METRICS: { key: Metric; label: string; unit: string; description: string }[] = [
  { key: "premium", label: "绝对溢价", unit: "%", description: "同日收盘价 ÷ 同日官方单位净值 − 1。历史净值披露后计算，属于事后观察口径。" },
  { key: "relative", label: "相对偏离", unit: "pp", description: "基金溢价 − 同指数可用基金溢价中位数。正值表示相对更贵；至少两只基金同日有数据才计算。" },
  { key: "structural", label: "结构性偏离", unit: "pp", description: "相对偏离最近 100 个有效交易观测点的中位数。完整观察窗不足 100 点时不展示。" },
  { key: "elastic", label: "弹性偏离", unit: "pp", description: "当前相对偏离 − 100 点结构性偏离。描述相对自身常态的变化，不代表确定的回归机会。" },
];
const RANGES = [{ label: "近 1 月", days: 22 }, { label: "近 3 月", days: 66 }, { label: "近 6 月", days: 132 }, { label: "近 1 年", days: 252 }, { label: "全部", days: 800 }];
const fmt = (n: number | null | undefined, digits = 2) => n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits);
const signed = (n: number | null | undefined, suffix = "%") => n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}${suffix}`;
const MARKET_NAMES: Record<Market, string> = { nasdaq: "纳斯达克 100", sp500: "标普 500" };
const fmtDateTime = (value: string | undefined) => { if (!value) return "等待数据"; const d = new Date(value); return Number.isNaN(+d) ? value : d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }); };
const fmtQuoteTime = (value: string | null | undefined) => value ? (/^\d{14}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)} ${value.slice(8, 10)}:${value.slice(10, 12)}` : value.replace("T", " ").replace(/\+08:00$/, "")) : "时间未提供";
function downloadText(content: string, filename: string) { const url = URL.createObjectURL(new Blob([content.startsWith("\uFEFF") ? content : "\uFEFF" + content], { type: "text/csv;charset=utf-8;" })); const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500); }

function previousNavRows(rows: Observation[]): Observation[] {
  const groups = new Map<string, Observation[]>();
  for (const row of rows) { const list = groups.get(row.code) || []; list.push(row); groups.set(row.code, list); }
  return [...groups.values()].flatMap(list => {
    const sorted = [...list].sort((a,b) => a.date.localeCompare(b.date));
    return sorted.slice(1).map((row,i) => ({ ...row, nav: sorted[i].nav, navDate: sorted[i].navDate || sorted[i].date }));
  }).sort((a,b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
}

export default function Home() {
  const [workspace, setWorkspace] = useState<"decision" | "charts" | "volatility">("decision");
  const [decisionHistory, setDecisionHistory] = useState<HistoryResponse | null>(null);
  const [decisionLoading, setDecisionLoading] = useState(true);
  const [decisionNotice, setDecisionNotice] = useState("");
  const decisionRequest = useRef(false);
  const [market, setMarket] = useState<Market>("nasdaq");
  const [mode, setMode] = useState<Mode>("live");
  const [history, setHistory] = useState<Partial<Record<Market, HistoryResponse>>>({});
  const [quotes, setQuotes] = useState<QuoteResponse | null>(null);
  const [imported, setImported] = useState<Observation[]>([]);
  const [metric, setMetric] = useState<Metric>("premium");
  const [range, setRange] = useState(66);
  const [selected, setSelected] = useState<string[]>(["513100", "159941", "513300", "159632"]);
  const [showMedian, setShowMedian] = useState(true);
  const [search, setSearch] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sort, setSort] = useState<{ key: Metric | "code"; asc: boolean }>({ key: "premium", asc: true });
  const [loading, setLoading] = useState(true);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");
  const [dialog, setDialog] = useState<"sources" | "import" | "alerts" | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [mobileNav, setMobileNav] = useState(false);
  const [activeNav, setActiveNav] = useState("decision");
  const [fromCode, setFromCode] = useState("513100");
  const [toCode, setToCode] = useState("513300");
  const [amount, setAmount] = useState(100000);
  const [cost, setCost] = useState(6);
  const [threshold, setThreshold] = useState(15);
  const [alertsOn, setAlertsOn] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const dataRequest = useRef(0);
  const requestRunning = useRef(false);
  const sample = useMemo(() => demoRows(), []);
  useEffect(() => {
    const readLocation = () => {
      const id = window.location.hash.slice(1);
      if (!["decision", "volatility", "valuation", "overview", "trends", "comparison", "swap"].includes(id)) return;
      setWorkspace((id === "volatility" || id === "valuation") ? "volatility" : id === "decision" ? "decision" : "charts");
      setActiveNav(id);
    };
    readLocation(); window.addEventListener("hashchange", readLocation);
    return () => window.removeEventListener("hashchange", readLocation);
  }, []);
  useEffect(() => { try { const f = JSON.parse(localStorage.getItem("etf-radar-favorites") || "[]"); if (Array.isArray(f)) setFavorites(f.filter(x => FUNDS.some(y => y.code === x))); const saved = JSON.parse(localStorage.getItem("etf-radar-alert") || "null"); if (saved && typeof saved.threshold === "number") { setThreshold(saved.threshold); setAlertsOn(!!saved.enabled); } } catch {} }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (!dialog && !detail) return; const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDialog(null); setDetail(null); } }; window.addEventListener("keydown", onKey); const before = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = before; }; }, [dialog, detail]);
  const loadQuotes = useCallback(async () => {
    setQuoteLoading(true);
    try { const res = await dataFetch("/api/market", { signal: AbortSignal.timeout(45000) }); if (!res.ok) throw new Error(`行情接口暂时不可用 (${res.status})`); const body = await res.json() as QuoteResponse; if (!body.quotes?.some(q => q.price != null && q.price > 0)) throw new Error("行情源暂未返回有效数据"); setQuotes(prev => { const valid = new Map(body.quotes.filter(q => q.price != null && q.price > 0).map(q => [q.code, q])); const merged = FUNDS.map(f => valid.get(f.code) || prev?.quotes.find(q => q.code === f.code)).filter((q): q is Quote => !!q); return { ...body, quotes: merged, snapshot: !!body.stale || valid.size < FUNDS.length }; }); }
    catch (error) { console.warn("ETF quote refresh", error); setQuotes(prev => prev ? { ...prev, snapshot: true } : prev); }
    finally { setQuoteLoading(false); }
  }, []);
  const loadHistory = useCallback(async (target: Market, force = false) => {
    const id = ++dataRequest.current; setLoading(true); setNotice("");
    if (!force) { try { const r = await dataFetch(`/data/history-${target}.json`); if (r.ok) { const b = await r.json() as HistoryResponse; if (b.rows?.length) setHistory(p => ({ ...p, [target]: p[target] && !p[target]!.snapshot ? p[target] : { ...b, snapshot: true } })); } } catch {} }
    try { const r = await dataFetch(`/api/history?market=${target}&days=800`, { signal: AbortSignal.timeout(90000) }); if (!r.ok) throw new Error(`历史数据接口暂时不可用 (${r.status})`); const b = await r.json() as HistoryResponse; if (!b.rows?.length) throw new Error(`暂无有效历史记录: ${b.errors?.join("; ") || "unknown"}`); setHistory(p => { const prior = p[target]; const refreshedCodes = new Set(b.rows.map(r => r.code)); const preserved = prior?.rows.filter(r => !refreshedCodes.has(r.code)) || []; const merged = [...preserved, ...b.rows].sort((a, c) => a.date.localeCompare(c.date) || a.code.localeCompare(c.code)); return { ...p, [target]: { ...b, rows: merged, snapshot: !!b.stale || preserved.length > 0 } }; }); if (id === dataRequest.current) setNotice(b.errors?.length ? "部分基金的数据源暂缺，曲线仅展示已核实记录。" : ""); }
    catch (error) { console.warn("ETF historical refresh", error); if (id === dataRequest.current) setNotice(archiveMode ? "本次归档读取未成功，继续保留已有记录及原始日期。可重试或导入 CSV。" : "在线历史数据暂未更新；如有归档数据，将保留其原始日期。可稍后重试或导入 CSV。"); }
    finally { if (id === dataRequest.current) setLoading(false); }
  }, []);
  useEffect(() => { dataFetch("/data/market.json").then(r => r.ok ? r.json() as Promise<QuoteResponse> : null).then(b => { if (b?.quotes?.length) setQuotes(p => p || { ...b, snapshot: true }); }).catch(() => {}); void loadQuotes(); }, [loadQuotes]);
  const loadDecision = useCallback(async () => {
    if (decisionRequest.current) return;
    decisionRequest.current = true; setDecisionLoading(true); setDecisionNotice("");
    try {
      const archived = await dataFetch("/data/decision-history-nasdaq.json");
      if (archived.ok) { const data = await archived.json() as HistoryResponse; if (data.rows?.length) setDecisionHistory(prior => prior && !prior.snapshot ? prior : { ...data, snapshot: true }); }
    } catch {}
    try {
      const response = await dataFetch("/api/decision-history?market=nasdaq&days=800", { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json() as HistoryResponse;
      if (!body.rows?.length) throw new Error("暂无有效决策数据");
      setDecisionHistory(prior => {
        const codes = new Set(body.rows.map(row => row.code));
        const retained = prior?.rows.filter(row => !codes.has(row.code)) || [];
        return { ...body, rows: [...retained,...body.rows].sort((a,b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code)), snapshot: !!body.stale || retained.length > 0 };
      });
      if (body.errors?.length) setDecisionNotice("部分数据源暂未更新，相关基金保留原始日期；历史统计只使用有效观测。");
    } catch { setDecisionHistory(prior => prior ? { ...prior, snapshot: true } : null); setDecisionNotice(archiveMode ? "本次归档读取未成功，保留已有记录及原始日期，可点击重新读取。" : "在线数据暂未更新，当前保留有原始日期的真实归档。可稍后点击刷新。"); }
    finally { decisionRequest.current = false; setDecisionLoading(false); }
  }, []);
  useEffect(() => { if (mode === "live" && workspace === "charts") void loadHistory(market); }, [market, mode, workspace, loadHistory]);
  useEffect(() => { if (mode === "live" && workspace === "decision") void loadDecision(); }, [mode, workspace, loadDecision]);
  useEffect(() => { if (workspace === "charts") document.getElementById(activeNav)?.scrollIntoView({behavior:"smooth",block:"start"}); }, [workspace, activeNav]);
  const decisionRows = useMemo(() => mode === "live" ? decisionHistory?.rows || [] : previousNavRows(mode === "demo" ? sample : imported), [mode, decisionHistory, sample, imported]);
  useEffect(() => { if (!autoRefresh || mode !== "live") return; const id = setInterval(() => { const cn = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Shanghai" })); const minute = cn.getHours() * 60 + cn.getMinutes(); if (!document.hidden && (archiveMode || (cn.getDay() > 0 && cn.getDay() < 6 && ((minute >= 570 && minute <= 690) || (minute >= 780 && minute <= 900))))) void loadQuotes(); }, 60000); return () => clearInterval(id); }, [mode, autoRefresh, loadQuotes]);
  useEffect(() => {
    if (!autoRefresh || mode !== "live" || workspace !== "decision") return;
    const timer = setInterval(() => { if (!document.hidden) { void loadDecision(); void loadQuotes(); } }, 300000);
    return () => clearInterval(timer);
  }, [autoRefresh, mode, workspace, loadDecision, loadQuotes]);
  useEffect(() => {
    if (!archiveMode || !autoRefresh || mode !== "live") return;
    const onPublished = () => {
      void loadQuotes();
      if (workspace === "decision") void loadDecision();
      if (workspace === "charts") void loadHistory(market, true);
    };
    window.addEventListener(DATA_UPDATED_EVENT, onPublished);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, onPublished);
  }, [autoRefresh, mode, workspace, market, loadQuotes, loadDecision, loadHistory]);
  const refresh = async () => { if (requestRunning.current) return; requestRunning.current = true; setRefreshing(true); await Promise.allSettled([workspace === "decision" ? loadDecision() : loadHistory(market, true), loadQuotes()]); setRefreshing(false); requestRunning.current = false; };
  const funds = useMemo(() => FUNDS.filter(f => f.market === market), [market]);
  const rawRows = mode === "demo" ? sample : mode === "import" ? imported : history[market]?.rows || [];
  const analyzed = useMemo(() => analyzeRows(rawRows).filter(p => funds.some(f => f.code === p.code)), [rawRows, funds]);
  const dates = useMemo(() => [...new Set(analyzed.map(p => p.date))].sort(), [analyzed]);
  const endDate = dates.at(-1) || "—";
  const chartDates = useMemo(() => dates.slice(-range), [dates, range]);
  const dateSet = useMemo(() => new Set(chartDates), [chartDates]);
  const visiblePoints = useMemo(() => analyzed.filter(p => dateSet.has(p.date)), [analyzed, dateSet]);
  const latestPoints = useMemo(() => { const map = new Map<string, AnalyzedPoint>(); for (const p of analyzed) if (!map.has(p.code) || map.get(p.code)!.date < p.date) map.set(p.code, p); return map; }, [analyzed]);
  const endPoints = useMemo(() => analyzed.filter(p => p.date === endDate), [analyzed, endDate]);
  const med = endPoints.length >= 2 ? median(endPoints.map(p => p.premium)) : null;
  const minPoint = endPoints.reduce<AnalyzedPoint | null>((a, p) => !a || p.premium < a.premium ? p : a, null);
  const maxPoint = endPoints.reduce<AnalyzedPoint | null>((a, p) => !a || p.premium > a.premium ? p : a, null);
  const spread = endPoints.length >= 2 && minPoint && maxPoint ? maxPoint.premium - minPoint.premium : null;
  const medianHistory = useMemo(() => { const m = new Map<string, number>(); analyzed.forEach(p => { if (p.median != null) m.set(p.date, p.median); }); return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])); }, [analyzed]);
  const rank = med == null ? null : percentile(medianHistory.map(p => p[1]), med);
  const currentMetric = METRICS.find(m => m.key === metric)!;
  const activeFunds = funds.filter(f => selected.includes(f.code));
  const chartData = useMemo<ChartDatum[]>(() => { const map = new Map<string, ChartDatum>(); for (const d of chartDates) map.set(d, { date: d }); for (const p of visiblePoints) { const d = map.get(p.date)!; d[p.code] = p[metric]; if (p.median != null) d.median = metric === "premium" ? p.median : 0; } return [...map.values()]; }, [visiblePoints, metric, chartDates]);
  const chartSeries: ChartSeries[] = activeFunds.map(f => ({ key: f.code, label: f.name, color: f.color }));
  if (showMedian) chartSeries.push({ key: "median", label: metric === "premium" ? "市场中位数" : "零基准", color: "#90a0b3", dashed: true });
  const sortedFunds = useMemo(() => funds.filter(f => (!onlyFavorites || favorites.includes(f.code)) && (`${f.name}${f.code}`.includes(search.trim()))).sort((a, b) => { if (sort.key === "code") return a.code.localeCompare(b.code) * (sort.asc ? 1 : -1); const ap = latestPoints.get(a.code)?.[sort.key]; const bp = latestPoints.get(b.code)?.[sort.key]; if (ap == null) return 1; if (bp == null) return -1; return (ap - bp) * (sort.asc ? 1 : -1); }), [funds, onlyFavorites, favorites, search, sort, latestPoints]);
  const pairData = useMemo<ChartDatum[]>(() => {
    const map = new Map<string, { from?: AnalyzedPoint; to?: AnalyzedPoint }>();
    analyzed.forEach(p => { if (p.code === fromCode || p.code === toCode) { const row = map.get(p.date) || {}; if (p.code === fromCode) row.from = p; if (p.code === toCode) row.to = p; map.set(p.date, row); } });
    const gaps: number[] = [];
    const all = [...map.entries()].sort((a,b) => a[0].localeCompare(b[0])).map(([date,p]) => { const gap = p.from && p.to ? p.from.premium-p.to.premium : null; if (gap != null) gaps.push(gap); const normal = gap != null && gaps.length >= 100 ? median(gaps.slice(-100)) : null; return { date, gap, normal }; });
    return all.filter(p => dateSet.has(p.date));
  }, [analyzed, fromCode, toCode, dateSet]);
  const pairLatest = [...pairData].reverse().find(p => typeof p.gap === "number");
  const aPoint = analyzed.find(p => p.code === fromCode && p.date === pairLatest?.date);
  const bPoint = analyzed.find(p => p.code === toCode && p.date === pairLatest?.date);
  const effect = aPoint && bPoint && fromCode !== toCode ? ((1 + aPoint.premium / 100) / (1 + bPoint.premium / 100) * (1 - cost / 10000) - 1) * 100 : null;
  const amountEffect = aPoint && bPoint && fromCode !== toCode ? amount * (1 - cost / 10000) / (1 + bPoint.premium / 100) - amount / (1 + aPoint.premium / 100) : null;
  const detailFund = FUNDS.find(f => f.code === detail);
  const detailPoint = detail ? latestPoints.get(detail) : null;
  const detailData: ChartDatum[] = visiblePoints.filter(p => p.code === detail).map(p => ({ date: p.date, price: p.price, nav: p.nav }));
  const quoteMap = new Map(quotes?.quotes.map(q => [q.code, q]));
  const triggerFunds = mode === "live" && alertsOn ? funds.filter(f => (quoteMap.get(f.code)?.premium ?? -Infinity) > threshold) : [];
  const sourceLabel = archiveMode && (workspace === "volatility" || mode === "live") ? "定时数据快照" : workspace === "volatility" ? activeNav === "valuation" ? "指数估值与历史" : "指数行情与历史" : mode === "demo" ? "模拟演示" : mode === "import" ? "本地导入" : (workspace === "decision" ? decisionHistory?.snapshot : history[market]?.snapshot) ? "真实归档" : "公开市场数据";
  function changeMarket(next: Market) { setMarket(next); const list = FUNDS.filter(f => f.market === next); setSelected(list.slice(0, 4).map(f => f.code)); setFromCode(list[0].code); setToCode(list[1].code); setSearch(""); }
  function toggleFund(code: string) { setSelected(p => p.includes(code) ? p.filter(c => c !== code) : [...p, code]); }
  function favorite(code: string) { setFavorites(p => { const n = p.includes(code) ? p.filter(c => c !== code) : [...p, code]; try { localStorage.setItem("etf-radar-favorites", JSON.stringify(n)); } catch {} return n; }); }
  function navigate(id: string) { setMobileNav(false); if (id === "sources") { setDialog("sources"); return; } setActiveNav(id); setWorkspace((id === "volatility" || id === "valuation") ? "volatility" : id === "decision" ? "decision" : "charts"); window.history.replaceState(null, "", `#${id}`); if (id === "volatility" || id === "valuation" || id === "decision") window.scrollTo({top:0,behavior:"smooth"}); }
  function exportData() { if (!analyzed.length) { setToast("暂无可导出的数据"); return; } const rows = analyzed.filter(p => dateSet.has(p.date)); const lines = ["date,code,name,price,nav,navDate,premium_pct,median_pct,relative_pp,structural_pp,elastic_pp,data_mode", ...rows.map(p => [p.date, p.code, FUNDS.find(f => f.code === p.code)?.name, p.price, p.nav, p.navDate || p.date, p.premium.toFixed(6), p.median?.toFixed(6) ?? "", p.relative?.toFixed(6) ?? "", p.structural?.toFixed(6) ?? "", p.elastic?.toFixed(6) ?? "", mode === "demo" ? "SIMULATED" : mode === "import" ? "USER_IMPORT" : "OBSERVED_HISTORICAL"].join(","))]; downloadText(lines.join("\r\n"), `ETF-${market}-${mode}-${endDate}.csv`); setToast(`已导出 ${rows.length} 条记录，包含全部溢价指标`); }
  async function importFile(file: File) { if (file.size > 6 * 1024 * 1024) { setImportErrors(["文件请控制在 6 MB 以内。"]); return; } const result = parseCsv(await file.text()); if (result.errors.length) { setImportErrors(result.errors); return; } if (!result.rows.length) { setImportErrors(["没有可用数据，请使用示例模板。"]); return; } setImported(result.rows); const firstMarket = FUNDS.find(f => f.code === result.rows[0].code)?.market; if (firstMarket) changeMarket(firstMarket); setMode("import"); setImportErrors([]); setDialog(null); setToast(`已在当前浏览器导入 ${result.rows.length} 条记录，请自行确认来源`); }
  function saveAlert() { setAlertsOn(true); try { localStorage.setItem("etf-radar-alert", JSON.stringify({ threshold, enabled: true })); } catch {} setDialog(null); setToast("已保存页面内阈值提示；不会发送手机或后台通知"); }

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "is-open" : ""}`}>
      <a className="brand" href="#decision" onClick={() => navigate("decision")} aria-label="ETF溢价雷达首页"><span className="brand-icon"><Radar size={24} strokeWidth={1.8} /></span><span><strong>ETF RADAR</strong><small>跨境 ETF 溢价雷达</small></span></a>
      <div className="sidebar-label">工作空间</div>
      <nav aria-label="主导航"><button className={`nav-item ${workspace === "decision" ? "active" : ""}`} onClick={() => navigate("decision")}><Radar size={19} /><span>纳指决策台</span><span className="nav-pill">12</span></button><button className={`nav-item ${workspace === "volatility" ? "active" : ""}`} onClick={() => navigate("volatility")}><Activity size={19} /><span>恐慌指数与回测</span></button>{[{ id: "overview", label: "全市场曲线", Icon: LayoutDashboard }, { id: "trends", label: "溢价走势", Icon: TrendingUp }, { id: "comparison", label: "ETF 对比", Icon: BarChart3 }, { id: "swap", label: "换仓测算", Icon: Repeat2 }].map(({ id, label, Icon }) => <button key={id} className={`nav-item ${workspace === "charts" && activeNav === id ? "active" : ""}`} onClick={() => navigate(id)}><Icon size={19} /><span>{label}</span>{id === "overview" && <span className="nav-pill">{FUNDS.length}</span>}</button>)}</nav>
      <div className="sidebar-label second">工具与设置</div>
      <button className="nav-item" onClick={() => setDialog("alerts")}><Bell size={19} /><span>溢价提示</span>{alertsOn && <span className="tiny-indicator" />}</button>
      <button className="nav-item" onClick={() => setDialog("import")}><FileUp size={19} /><span>导入历史数据</span></button>
      <button className="nav-item" onClick={() => setDialog("sources")}><Database size={19} /><span>数据与方法</span></button>
      <div className="sidebar-bottom"><div className="side-note"><span className="side-note-icon"><ShieldCheck size={20} /></span><strong>每一条曲线，都有依据</strong><p>价格、净值与时间对齐。<br />让溢价的变化清晰可见。</p><button onClick={() => setDialog("sources")}>了解计算口径 <CircleHelp size={14} /></button></div><div className="side-footer"><span className="avatar">R</span><span>公开研究工作台<small>公开网页 · 无需登录</small></span><Settings2 size={16} /></div></div>
    </aside>
    {mobileNav && <button className="nav-backdrop" aria-label="关闭菜单" onClick={() => setMobileNav(false)} />}
    <div className="main-shell"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="打开菜单"><Menu size={21} /></button><span>研究工作台</span><span className="crumb-slash">/</span><strong>{workspace === "volatility" ? "恐慌指数与长期回测" : workspace === "decision" ? "纳指 ETF 决策台" : "全市场溢价曲线"}</strong></div><div className="topbar-actions"><span className={`source-chip ${workspace !== "volatility" && mode === "demo" ? "sample" : ""}`}><span />{sourceLabel}</span><span className="timezone">北京时间 UTC+8</span><button className={`icon-button ${triggerFunds.length ? "has-alert" : ""}`} onClick={() => setDialog("alerts")} aria-label="设置页面溢价提示"><Bell size={19} /></button><button className="icon-button" onClick={() => workspace === "volatility" ? document.getElementById(activeNav === "valuation" ? "valuation-methods" : "volatility-methods")?.scrollIntoView({ behavior: "smooth", block: "start" }) : setDialog("sources")} aria-label="数据说明"><CircleHelp size={19} /></button></div></header>
      <main>
        {archiveMode && <><div className="inline-notice" role="note">{archiveNotice}</div><DataUpdateStatus /></>}
        {workspace === "volatility" ? <VolatilityWorkspace showValuation={activeNav === "valuation"} onNavigate={navigate} /> : workspace === "decision" ? <>
          <div className="decision-global-tools"><span>{archiveMode ? "12 只纳指 ETF · 定时快照与历史规则" : "12 只纳指 ETF · 参考规则与实时数据分别标注"}</span><div><label className="select-wrap"><span className="sr-only">决策台数据模式</span><select aria-label="决策台数据模式" value={mode} onChange={e => setMode(e.target.value as Mode)}><option value="live">{archiveMode ? "定时快照" : "真实数据"}</option><option value="demo">模拟演示</option>{imported.length > 0 && <option value="import">导入数据</option>}</select><ChevronDown size={14}/></label><button className="button secondary" onClick={() => navigate("trends")}><TrendingUp size={16}/>全市场曲线</button></div></div>
          {decisionNotice && mode === "live" && <div className="inline-notice" role="status">{decisionNotice}</div>}
          <DecisionWorkspace rows={decisionRows} quotes={mode === "live" ? quotes?.quotes || [] : []} mode={mode} loading={decisionLoading && mode === "live"} fetchedAt={decisionHistory?.fetchedAt} snapshot={mode === "live" && !!decisionHistory?.snapshot} onRefresh={() => void refresh()} />
        </> : <>
        <section className="page-intro" id="overview"><div><div className="eyebrow">CROSS-BORDER ETF MONITOR</div><h1>看清溢价，把握每一次变化<span className="heading-dot">.</span></h1><p>纳指与标普 ETF 的溢价、偏离与价差，一站式可视化。</p></div><div className="intro-actions"><button className="button secondary" onClick={exportData}><Download size={16} />导出数据</button><button className="button primary" disabled={refreshing || mode !== "live"} onClick={() => void refresh()}><RefreshCw size={16} className={refreshing ? "spin" : ""} />{refreshing ? "读取中" : archiveMode ? "检查最新数据" : "刷新行情"}</button></div></section>
        <div className="market-toolbar"><div className="market-tabs" role="tablist" aria-label="指数分类">{(["nasdaq", "sp500"] as Market[]).map(m => <button role="tab" aria-selected={market === m} className={market === m ? "selected" : ""} key={m} onClick={() => changeMarket(m)}><span className="index-symbol">{m === "nasdaq" ? "N" : "S"}</span>{MARKET_NAMES[m]}<span className="tab-count">{FUNDS.filter(f => f.market === m).length}</span></button>)}</div><div className="data-controls"><label className="select-wrap"><span className="sr-only">数据模式</span><select value={mode} onChange={e => setMode(e.target.value as Mode)}><option value="live">{archiveMode ? "定时快照" : "真实数据"}</option><option value="demo">模拟演示</option>{imported.length > 0 && <option value="import">导入数据</option>}</select><ChevronDown size={14} /></label><span className="last-update">历史净值日 <b>{endDate}</b></span></div></div>
        <div className={`context-bar ${mode === "demo" ? "warning" : ""}`}><Info size={16} /><span>{mode === "demo" ? "当前所有数值与曲线均为模拟演示，不代表真实行情。可切换「真实数据」查看已核实记录。" : mode === "import" ? "当前使用你导入的数据。数据只在本浏览器中分析，刷新页面后需重新导入。" : "历史图表使用同日收盘价与官方净值；最新行情单独展示。QDII 净值披露有延迟，两种口径请勿混用。"}</span><button onClick={() => setDialog("sources")}>查看口径</button></div>
        {notice && mode === "live" && <div className="inline-notice" role="status">{notice}</div>}
        {triggerFunds.length > 0 && <div className="threshold-notice"><Bell size={16} />{triggerFunds.map(f => f.name).join("、")} 的最新参考溢价超过你设置的 {threshold}% 阈值。<button onClick={() => setDialog("alerts")}>调整提示</button></div>}
        <section className="stat-grid" aria-label="历史溢价概览">
          <Stat label="市场中位溢价" value={fmt(med)} unit="%" detail={`${endPoints.length} 只同日有效基金 · ${endDate}`} color="#0b8a78" values={medianHistory.slice(-30).map(p => p[1])} tag="同日净值口径" />
          <Stat label="最低历史溢价" value={fmt(minPoint?.premium)} unit="%" detail={minPoint ? `${FUNDS.find(f => f.code === minPoint.code)?.name} · ${minPoint.code}` : "等待有效记录"} color="#4e7ce3" values={analyzed.filter(p => p.code === minPoint?.code).slice(-30).map(p => p.premium)} tag="同日横向比较" />
          <Stat label="最大溢价差" value={fmt(spread)} unit="pp" detail="最高溢价 − 最低溢价 · 百分点" color="#d9973c" values={dates.slice(-30).map(d => { const v = analyzed.filter(p => p.date === d).map(p => p.premium); return v.length > 1 ? Math.max(...v) - Math.min(...v) : 0; })} tag="同指数基金" />
          <div className="stat-card percentile-card"><div className="stat-label">样本历史分位 <span className="muted-icon"><BarChart3 size={16} /></span></div><div className="stat-value">{fmt(rank, 1)}<span>%</span></div><div className="percentile-track"><span style={{ left: `${Math.min(98, Math.max(2, rank ?? 0))}%` }} /></div><div className="percentile-caption"><span>历史较低</span><span>历史较高</span></div><div className="stat-detail">{medianHistory.length} 个有效交易日 · 不代表未来涨跌</div></div>
        </section>
        <section className="panel trend-panel" id="trends"><div className="panel-heading"><div><h2><span className="title-mark" />溢价趋势</h2><p>穿过短期波动，观察每只 ETF 的真实溢价变化</p></div><div className="range-switch" aria-label="历史范围">{RANGES.map(r => <button key={r.days} onClick={() => setRange(r.days)} className={range === r.days ? "active" : ""}>{r.label}</button>)}</div></div><div className="chart-toolbar"><div className="metric-tabs">{METRICS.map(m => <button className={metric === m.key ? "active" : ""} onClick={() => setMetric(m.key)} key={m.key}>{m.label}</button>)}</div><label className="checkbox-label"><input type="checkbox" checked={showMedian} onChange={e => setShowMedian(e.target.checked)} />{metric === "premium" ? "市场中位数" : "零基准"}</label></div><div className="chart-meta"><span>{currentMetric.label}（{currentMetric.unit}）</span><span>{chartDates[0] || "—"} 至 {endDate}{loading && mode === "live" && <span className="fetching"><RefreshCw size={12} className="spin" />同步中</span>}</span></div><div className="main-chart"><PremiumChart data={chartData} series={chartSeries} unit={currentMetric.unit} height={340} showBrush title={`${MARKET_NAMES[market]} ETF ${currentMetric.label}`} emptyText={loading ? "正在载入同日价格与净值，请稍候…" : "暂无可验证的历史数据，可重试或导入 CSV"} /></div><div className="chart-legend">{funds.map(f => <button key={f.code} className={!selected.includes(f.code) ? "muted" : ""} onClick={() => toggleFund(f.code)} aria-pressed={selected.includes(f.code)}><span className="legend-check" style={{ background: selected.includes(f.code) ? f.color : "transparent", borderColor: f.color }}>{selected.includes(f.code) && <Check size={10} strokeWidth={3} />}</span>{f.name}<span className="legend-code">{f.code}</span></button>)}</div><div className="chart-explanation"><Info size={14} /><span>{currentMetric.description}</span><span className="chart-hint">滑动底部选区可缩放</span></div></section>
        <section className="panel comparison-panel" id="comparison"><div className="panel-heading"><div><h2><span className="title-mark" />ETF 全景对比 <span className="count-badge">{funds.length}</span></h2><p>点击基金查看价格与净值曲线 · 历史指标截至各基金的标注日期</p></div><div className="table-tools"><label className="search-box"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索名称 / 代码" aria-label="搜索ETF" /></label><button className={`icon-button filter-button ${onlyFavorites ? "on" : ""}`} onClick={() => setOnlyFavorites(!onlyFavorites)} title="只看自选" aria-label="只看自选" aria-pressed={onlyFavorites}><Star size={17} fill={onlyFavorites ? "currentColor" : "none"} /></button></div></div><div className="table-scroll"><table><thead><tr><th className="fund-column"><button onClick={() => setSort({ key: "code", asc: sort.key === "code" ? !sort.asc : true })}>基金名称 / 代码 <SlidersHorizontal size={12} /></button></th><th>收盘价 / 净值</th>{METRICS.map(m => <th key={m.key}><button onClick={() => setSort({ key: m.key, asc: sort.key === m.key ? !sort.asc : true })}>{m.label}<ChevronDown size={12} className={sort.key === m.key && !sort.asc ? "rotate" : ""} /></button><small>{m.unit === "%" ? "%" : "百分点"}</small></th>)}<th>近 1 月走势</th><th>图表</th></tr></thead><tbody>{sortedFunds.map(f => { const p = latestPoints.get(f.code); return <tr key={f.code}><td><div className="fund-cell"><button className={`star-button ${favorites.includes(f.code) ? "selected" : ""}`} onClick={() => favorite(f.code)} aria-label={`${favorites.includes(f.code) ? "取消" : "添加"}自选 ${f.name}`}><Star size={15} fill={favorites.includes(f.code) ? "currentColor" : "none"} /></button><button className="fund-name" onClick={() => setDetail(f.code)}><strong>{f.name}</strong><span>{f.code}<span className="exchange-tag">{f.code.startsWith("5") ? "沪" : "深"}</span></span></button></div></td><td><div className="price-pair">{fmt(p?.price, 3)}<small>净值 {fmt(p?.nav, 4)}</small><small>{p?.date || "暂无历史"}</small></div></td><td><span className={`premium-cell ${(p?.premium ?? 0) > 0 ? "positive" : "negative"}`}>{signed(p?.premium)}</span></td><td className="number">{signed(p?.relative, "")}</td><td className="number">{signed(p?.structural, "")}</td><td><span className={`elastic-cell ${(p?.elastic ?? 0) > 0 ? "warm" : "cool"}`}>{signed(p?.elastic, "")}</span></td><td><MiniSparkline values={analyzed.filter(x => x.code === f.code).slice(-22).map(x => x.premium)} color={f.color} width={98} height={30} /></td><td><button className={`compare-check ${selected.includes(f.code) ? "checked" : ""}`} onClick={() => toggleFund(f.code)} aria-label={`${selected.includes(f.code) ? "从曲线移除" : "添加曲线"}${f.name}`} aria-pressed={selected.includes(f.code)}>{selected.includes(f.code) ? <Check size={14} /> : <span>+</span>}</button></td></tr>; })}</tbody></table>{!sortedFunds.length && <div className="table-empty">{onlyFavorites ? "当前指数下还没有自选基金，点击星标即可添加。" : "没有匹配的基金，请尝试其他名称或代码。"}</div>}</div><div className="table-bottom"><span>共 {sortedFunds.length} 只基金 · 已选 {activeFunds.length} 条曲线</span><span>pp 为百分点 · 空值表示有效观察不足</span></div></section>
        <div className="bottom-grid"><section className="panel swap-panel" id="swap"><div className="panel-heading"><div><h2><span className="title-mark" />换仓价差观察</h2><p>把眼前的价差，放回历史中衡量</p></div><span className="subtle-badge">同指数比较</span></div><div className="pair-controls"><label><span>卖出观察</span><div className="select-wrap"><select value={fromCode} onChange={e => setFromCode(e.target.value)} aria-label="卖出基金">{funds.map(f => <option value={f.code} key={f.code}>{f.name} · {f.code}</option>)}</select><ChevronDown size={14} /></div></label><button className="swap-button" aria-label="交换两只基金" onClick={() => { setFromCode(toCode); setToCode(fromCode); }}><Repeat2 size={18} /></button><label><span>买入观察</span><div className="select-wrap"><select value={toCode} onChange={e => setToCode(e.target.value)} aria-label="买入基金">{funds.map(f => <option value={f.code} key={f.code}>{f.name} · {f.code}</option>)}</select><ChevronDown size={14} /></div></label></div><div className="pair-stats"><div><span>同日溢价差</span><strong>{fmt(typeof pairLatest?.gap === "number" ? pairLatest.gap : null)} <small>pp</small></strong></div><div><span>100 点常态价差</span><strong>{fmt(typeof pairLatest?.normal === "number" ? pairLatest.normal : null)} <small>pp</small></strong></div><div><span>超出常态的部分</span><strong className="teal-text">{signed(typeof pairLatest?.gap === "number" && typeof pairLatest.normal === "number" ? pairLatest.gap - pairLatest.normal : null, "")} <small>pp</small></strong></div></div><PremiumChart data={pairData} series={[{ key: "gap", label: "溢价差", color: "#148e7e" }, { key: "normal", label: "常态价差", color: "#a5adb9", dashed: true }]} unit="pp" height={205} title="两只ETF溢价差趋势" emptyText="两只基金需要有同日有效数据" /><div className="small-legend"><span><i style={{ background: "#148e7e" }} />溢价差</span><span><i className="dashed" />100 点常态价差</span><span>{pairLatest?.date || "等待数据"}</span></div><div className="calculator"><div className="calculator-inputs"><label>假设卖出金额（元）<input type="number" min="0" step="1000" value={amount} onChange={e => setAmount(Math.max(0, Math.min(1e10, Number(e.target.value) || 0)))} /></label><label>双边总成本（bp）<input type="number" min="0" max="10000" step="1" value={cost} onChange={e => setCost(Math.max(0, Math.min(10000, Number(e.target.value) || 0)))} /></label></div><div className="calculator-result"><span>理论净值资产变化 <small>在等效标的与上述成本假设下</small></span><strong className={(effect ?? 0) >= 0 ? "teal-text" : "orange-text"}>{effect == null ? "—" : `${effect >= 0 ? "+" : ""}¥${(amountEffect ?? 0).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`}<small>{signed(effect)}</small></strong></div></div><p className="panel-footnote">历史收盘测算，非可成交报价；未计滑点、跟踪差异和换仓期间的价格变化。此数值不是获利承诺。{fromCode === toCode && "请选择两只不同的基金。"}</p></section>
        <section className="panel latest-panel"><div className="panel-heading"><div><h2><span className="title-mark" />最新行情快照</h2><p>价格与参考净值，保留各自的时间</p></div><Activity size={19} className="teal-text" /></div><div className="snapshot-status"><span>{mode !== "live" ? "请切换真实数据查看" : quotes?.snapshot ? "已归档快照" : quoteLoading ? "行情同步中" : "最近获取"}</span><span>{mode === "live" ? fmtDateTime(quotes?.fetchedAt) : "—"}</span></div><div className="quote-list">{funds.slice(0, 5).map(f => { const q = mode === "live" ? quoteMap.get(f.code) : undefined; return <button className="quote-item" key={f.code} onClick={() => setDetail(f.code)}><span className="quote-monogram" style={{ color: f.color, background: `${f.color}12` }}>{f.name.slice(0, 1)}</span><span className="quote-title"><strong>{f.name}</strong><small>{q ? fmtQuoteTime(q.quoteTime) : "尚无行情快照"}</small></span><span className="quote-numbers"><strong>{fmt(q?.price, 3)}</strong><small className={(q?.changePct ?? 0) >= 0 ? "orange-text" : "teal-text"}>{signed(q?.changePct)}</small></span></button>; })}</div><div className="live-note"><Info size={17} /><div><strong>行情涨跌 ≠ 溢价变化</strong><p>以上涨跌幅相对前收盘价。点击基金查看 IOPV 参考溢价与已披露净值口径。</p></div></div><label className="auto-refresh"><span>{archiveMode ? "页面可见时每 60 秒检查已发布数据" : "交易时段每 60 秒刷新行情"}<small>{archiveMode ? "自动读取后台发布的快照，采集结果见页面顶部" : "仅页面打开时生效 · 不保证源端实时性"}</small></span><input type="checkbox" checked={autoRefresh} onChange={e => setAutoRefresh(e.target.checked)} /></label><button className="text-button sources-link" onClick={() => setDialog("sources")}><Database size={15} />数据来源与计算说明</button></section></div>
        <footer className="page-footer"><span className="footer-brand"><Radar size={16} />ETF RADAR<span>让每一分溢价，有迹可循。</span></span><span>仅供信息研究，不构成投资建议。<button onClick={() => setDialog("sources")}>数据说明</button></span></footer>
        </>}
      </main>
    </div>
    {toast && <div className="toast" role="status"><Check size={17} />{toast}</div>}
    {(dialog || detail) && <div className="modal-overlay" onMouseDown={e => { if (e.target === e.currentTarget) { setDialog(null); setDetail(null); } }}><section className={`modal ${detail ? "wide-modal" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-header"><h2 id="modal-title">{detailFund ? `${detailFund.name} · ${detailFund.code}` : dialog === "sources" ? "数据来源与计算方法" : dialog === "import" ? "导入历史数据" : "页面内溢价提示"}</h2><button className="icon-button" onClick={() => { setDialog(null); setDetail(null); }} aria-label="关闭弹窗"><X size={20} /></button></div>
      {dialog === "sources" && <div className="method-content"><div className="method-callout"><ShieldCheck size={22} /><div><strong>同一条曲线，保持同一种计算口径。</strong><p>真实历史、最新行情、模拟演示与导入数据分别标注。无数据时留空，不补造历史走势。</p></div></div><h3>真实数据来自哪里</h3><div className="source-card"><span>行情快照</span><strong>腾讯财经公开行情</strong><a href="https://gu.qq.com/sh513100" target="_blank" rel="noreferrer">行情来源 <ExternalLink size={13} /></a><p>展示源端价格与行情时间，可能存在延迟。IOPV 只有在数值有效且与源端溢价比值校验通过时使用；IOPV 独立时间若未提供，会明确说明。</p></div><div className="source-card"><span>同日历史价格与净值</span><strong>东方财富 / 天天基金 / 腾讯财经</strong><a href="https://fundf10.eastmoney.com/jjjz_513100.html" target="_blank" rel="noreferrer">净值来源 <ExternalLink size={13} /></a><p>使用不复权日收盘价与相同净值日期的单位净值联结。只保留日期与基金代码都匹配的记录。基金公司披露为准；API 可用性与更新频率不作保证。</p></div><h3>决策台与同日曲线的口径</h3><p>纳指决策台的历史参考溢价使用收盘价与严格早于收盘日期的上一可用净值观测配对，保留两者日期；结构性偏离为近 100 个相对偏离的中位数。全市场曲线仍按同日收盘价与同日净值配对。两种口径的数值与历史统计不能直接混用。行情与净值源未提供全部历史公告时间，因此决策台的统计属于事后回看，不宣称当时可执行或无前视偏差。</p><h3>指标怎么计算</h3>{METRICS.map(m => <div className="method-row" key={m.key}><strong>{m.label}</strong><p>{m.description}</p></div>)}<div className="method-row"><strong>历史分位</strong><p>当前市场中位溢价在可用市场中位序列中的百分位，并列值取中秩。展示实际样本数量，不把不足三年的样本称为三年分位。基金成立日不同、缺失记录与当日可用基金变化均可能影响比较。</p></div><div className="method-row"><strong>换仓测算</strong><p>理论净值资产变化比例 = (1 + 卖出溢价) ÷ (1 + 买入溢价) × (1 − 双边总成本) − 1。输入的成本单位为 bp，1 bp = 0.01%。金额变化 = 卖出市值 × (1 − 总成本) ÷ (1 + 买入溢价) − 卖出市值 ÷ (1 + 卖出溢价)。常态价差按两只基金最近100个共同有效观测的价差中位数计算。该测算依赖等效资产假设，未包含滑点与跟踪差异。</p></div><h3>关于实时与历史</h3><p>历史同日官方净值需要等待披露后才能计算，不能据此假设交易当时已知，亦不适合直接当作无前视偏差的策略回测。最新价格 ÷ 最近披露净值形成的「滞后净值参考溢价」不等同实时公允溢价。</p><p>当前历史范围：{dates[0] || "—"} 至 {endDate}。最近获取：{fmtDateTime(history[market]?.fetchedAt)}（北京时间）。{history[market]?.snapshot && "目前展示归档数据。"}</p><p className="muted-text">本工具用于观察与比较，不输出确定买卖建议，也不提供未经验证的回测收益。</p></div>}
      {dialog === "import" && <div className="import-content"><p>导入自己的同日收盘价与官方净值，自动生成全部四类溢价曲线。文件只在当前浏览器读取。</p><button className="upload-zone" onClick={() => fileRef.current?.click()}><span><FileUp size={32} /></span><strong>选择 CSV 文件</strong><small>UTF-8 编码 · 最大 6 MB</small></button><input type="file" ref={fileRef} accept=".csv,text/csv" hidden onChange={e => { if (e.target.files?.[0]) void importFile(e.target.files[0]); e.target.value = ""; }} /><div className="csv-format"><strong>必需列</strong><code>date,code,price,nav</code><p>日期格式 YYYY-MM-DD；代码保留 6 位；price 与 nav 必须为正数。可选 navDate 必须与 date 相同。重复日期与代码将提示错误。</p></div><button className="button secondary" onClick={() => downloadText(toCsv(sample.filter(p => p.code === "513100" || p.code === "513300").slice(-240)), "ETF-CSV-template-SIMULATED.csv")}><Download size={16} />下载模拟数据格式模板</button><p className="panel-footnote">模板数值仅为演示。结构性偏离与弹性偏离需要至少 100 个有效相对偏离记录；相对偏离需要同日至少两只同指数基金。</p>{importErrors.length > 0 && <div className="import-errors" role="alert"><strong>请先修正以下问题</strong><ul>{importErrors.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul>{importErrors.length > 12 && <p>另有 {importErrors.length - 12} 处问题。</p>}</div>}</div>}
      {dialog === "alerts" && <div className="alert-content"><div className="method-callout"><Bell size={24} /><div><strong>给高溢价加一条观察线</strong><p>当当前指数内任一 ETF 的最新参考溢价超过阈值时，在本页面显示提示。</p></div></div><label className="threshold-input">参考溢价阈值（%）<input type="number" min="-50" max="1000" step="0.5" value={threshold} onChange={e => setThreshold(Math.max(-50, Math.min(1000, Number(e.target.value) || 0)))} /></label><p>仅在真实数据模式和页面打开时生效。源端行情可能延迟，部分基金使用最近披露净值，具体口径请打开基金详情核对。</p><p className="muted-text">这是浏览器内提示，不会发手机通知或在关闭页面后持续监控。</p><div className="modal-actions"><button className="button secondary" onClick={() => { setAlertsOn(false); try { localStorage.setItem("etf-radar-alert", JSON.stringify({ threshold, enabled: false })); } catch {} setDialog(null); setToast("已关闭页面内溢价提示"); }}>关闭提示</button><button className="button primary" onClick={saveAlert}>保存阈值</button></div></div>}
      {detailFund && <div className="detail-content"><p className="detail-subtitle">{MARKET_NAMES[detailFund.market]} · 历史净值日期 {detailPoint?.date || "暂无记录"}{mode === "demo" && <span className="sample-label">模拟演示</span>}</p><div className="detail-kpis">{METRICS.map(m => <div key={m.key}><span>{m.label}</span><strong>{fmt(detailPoint?.[m.key])}<small>{m.unit}</small></strong></div>)}</div><h3>收盘价与单位净值</h3><PremiumChart data={detailData} series={[{ key: "price", label: "同日收盘价", color: detailFund.color }, { key: "nav", label: "同日官方净值", color: "#99a7b7", dashed: true }]} unit="元" height={250} title="同日价格与净值对比" /><div className="small-legend"><span><i style={{ background: detailFund.color }} />收盘价</span><span><i className="dashed" />官方净值</span></div>{mode === "live" && (() => { const q = quoteMap.get(detailFund.code); return <div className="detail-quote"><h3>最新行情口径</h3>{q ? <><div className="detail-quote-grid"><div><span>最新价格</span><strong>{fmt(q.price, 3)}</strong><small>行情时间 {fmtQuoteTime(q.quoteTime)}</small></div><div><span>{q.basis === "iopv" ? "IOPV 参考溢价" : "滞后净值参考溢价"}</span><strong>{signed(q.premium)}</strong><small>{q.basis === "iopv" ? "价格 ÷ IOPV − 1" : "价格 ÷ 最近披露单位净值 − 1"}</small></div><div><span>IOPV</span><strong>{fmt(q.iopv, 4)}</strong><small>{q.iopvTime ? `IOPV时间 ${fmtQuoteTime(q.iopvTime)}` : "源端未提供独立 IOPV 时间"}</small></div><div><span>最近披露单位净值</span><strong>{fmt(q.nav, 4)}</strong><small>净值日期 {q.navDate || "源端未提供"}</small></div></div><p className="panel-footnote">IOPV 是参考估值，并非保证可成交的公允价值。时差、汇率、节假日与停牌均可能影响参考口径。</p></> : <p>暂未获取该基金有效行情。</p>}</div>; })()}</div>}
    </section></div>}
  </div>;
}

function Stat({ label, value, unit, detail, color, values, tag }: { label: string; value: string; unit: string; detail: string; color: string; values: number[]; tag: string }) {
  return <div className="stat-card"><div className="stat-label">{label}<span className="muted-icon"><Info size={14} /></span></div><div className="stat-value">{value}<span>{unit}</span><div className="stat-spark"><MiniSparkline values={values} color={color} width={94} height={38} /></div></div><div className="stat-tag">{tag}</div><div className="stat-detail">{detail}</div></div>;
}
