"use client";

import { archiveMode, assetUrl, dataFetch } from "@/lib/data-client";
import { DATA_UPDATED_EVENT } from "@/lib/update-status";

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { VolatilitySeries } from '@/lib/volatility-data';
import type { IndexValuation, PeObservation, PeTrack, ValuationSymbol } from '@/lib/valuation-types';
import { monthlyObservations, monthCutoff, monthNumber, priorValuationWindow, valuationQuoteDay, type ValuationYears } from '@/lib/valuation-analytics';
import { fetchForwardDisplay } from '@/lib/valuation-display';
import ValuationChart, { type ValuationLine } from './valuation-chart';
import ValuationSummary from './valuation-summary';
import ValuationDaily from './valuation-daily';
import ValuationAllocation from './valuation-allocation';
import { evaluateValuationAllocation } from '@/lib/valuation-allocation';
import styles from './valuation.module.css';

const indices: Record<ValuationSymbol, { name: string; archive: string }> = {
  SPX: { name: '标普500', archive: '/data/valuation-sp.json' },
  NDX: { name: '纳斯达克100', archive: '/data/valuation-ndx.json' },
};
const multiple = (value: number | null | undefined) => value == null ? '—' : `${value.toFixed(2)} 倍`;
const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
const beijingTime = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

function validPayload(value: IndexValuation, symbol: ValuationSymbol) {
  return value?.symbol === symbol && Array.isArray(value.trailing?.history) && Array.isArray(value.forward?.history);
}

function retainHistory(old: PeTrack | undefined, next: PeTrack): PeTrack {
  if (!old || old.id !== next.id || old.basis !== next.basis) return next;
  const byDate = new Map(old.history.map(row => [row.date, row]));
  for (const row of next.history) byDate.set(row.date, row);
  const reference = old.reference && (!next.reference || next.reference.date < old.reference.date) ? old.reference : next.reference;
  return { ...next, reference, history: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)) };
}

function trustedEmbed(url: string | undefined) {
  if (!url) return null;
  try {
    const link = new URL(url);
    return link.origin === 'https://historyofmarket.com' && link.pathname.startsWith('/embed/') ? link.href : null;
  } catch { return null; }
}

function SourceDetails({ track, label, cutoff, replay }: { track: PeTrack; label: string; cutoff: string; replay: boolean }) {
  const [openEmbed, setOpenEmbed] = useState(false);
  const embed = trustedEmbed(track.embedUrl);
  const notes = track.notes.filter(note => !replay || (note.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).every(date => date <= cutoff));
  return <div className={styles.source}>
    <strong>{label}</strong><p>{track.basis}</p>
    {notes.map(note => <p key={note}>{note}</p>)}
    {track.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.name} ↗</a>)}
    {embed && !replay && <div className={styles.embed}>
      <button type="button" onClick={() => setOpenEmbed(value => !value)} aria-expanded={openEmbed}>{openEmbed ? '收起来源图表' : '加载来源图表'}</button>
      {openEmbed && <iframe src={embed} title={`${label}来源图表`} loading="lazy" sandbox="allow-scripts allow-same-origin" referrerPolicy="strict-origin-when-cross-origin" />}
    </div>}
  </div>;
}

function PeCard({ label, track, allRows, cutoff, shortYears, longYears, independent, extra }: {
  label: string; track: PeTrack; allRows: PeObservation[]; cutoff: string;
  shortYears: ValuationYears; longYears: ValuationYears; independent?: ReactNode; extra?: ReactNode;
}) {
  const observed = allRows.at(-1);
  const cadence = track.frequency === 'quarterly' ? 3 : 1;
  const windows = [longYears, shortYears].map(years => priorValuationWindow(allRows, observed, years, track.comparison, cadence));
  const quarter = cadence === 3;
  const unit = quarter ? '期' : '个月';
  const reference = track.reference && track.reference.date <= cutoff ? track.reference : undefined;
  const oldest = allRows[0];
  const age = observed ? monthNumber(cutoff) - monthNumber(observed.date) : 0;
  return <article className={styles.card} aria-label={`${label}估值统计`}>
    <div className={styles.cardTop}><h4>{label}</h4><span>{quarter ? '季度观测' : track.comparison === 'snapshots' ? '公开快照' : '按月取样'}</span></div>
    <div className={styles.metric}><strong>{observed ? observed.value.toFixed(2) : '—'}</strong><span>倍</span></div>
    <p className={styles.date}>{observed ? `序列最新观测 ${observed.date}${age > cadence + 1 ? ' · 历史值' : ''}` : '连续估值数据待接入'}</p>
    <p className={styles.basis}>{track.basis}{track.sources[0] && <> · <a href={track.sources[0].url} target="_blank" rel="noreferrer">{track.sources[0].name}</a></>}</p>
    {reference && <div className={styles.reference}><strong>独立披露 {multiple(reference.value)}</strong><span>{reference.date} · {reference.basis}</span><a href={reference.source.url} target="_blank" rel="noreferrer">{reference.source.name} ↗</a></div>}
    {independent}
    <div className={styles.statGrid}>
      {windows.map(item => <div key={item.years}>
        <h5>近{item.years}年窗口</h5>
        <dl><div><dt>中位数</dt><dd>{multiple(item.median)}</dd></div><div><dt>估值百分位</dt><dd className={item.status === 'ready' ? styles.rank : undefined}>{percent(item.percentile)}</dd></div></dl>
        {item.status === 'ready' ? <>
          <div className={styles.percentBar} role="img" aria-label={`历史百分位 ${percent(item.percentile)}`}><i style={{ left: `${item.percentile}%` }} /></div>
          <p>估值更高的样本占 {percent(item.higherPct)}</p>
        </> : <p>{item.status === 'snapshots' ? '零散披露，仅列历史观测' : '可比连续样本不足'}</p>}
        <small>{item.count} {unit}{item.first && item.last ? ` · ${item.first.slice(0, 7)} 至 ${item.last.slice(0, 7)}` : ''}</small>
        {observed && item.first && item.last && monthNumber(observed.date) - monthNumber(item.first) + cadence < item.years * 12 &&
          <small>实际历史跨度约 {((monthNumber(item.last) - monthNumber(item.first) + cadence) / 12).toFixed(1)} 年</small>}
      </div>)}
    </div>
    {extra}
    {oldest && observed && <div className={styles.trackCoverage}>可见历史 {oldest.date} 至 {observed.date}</div>}
  </article>;
}

export default function ValuationWorkspace({ series, autoRefresh = true }: { series: VolatilitySeries[]; autoRefresh?: boolean }) {
  const [symbol, setSymbol] = useState<ValuationSymbol>('SPX');
  const [view, setView] = useState<'daily' | 'monthly'>('daily');
  const [archive, setArchive] = useState<Partial<Record<ValuationSymbol, IndexValuation>>>({});
  const [displayTracks, setDisplayTracks] = useState<Partial<Record<ValuationSymbol, PeTrack>>>({});
  const [displayErrors, setDisplayErrors] = useState<Partial<Record<ValuationSymbol, boolean>>>({});
  const [forwardMode, setForwardMode] = useState<'terminal' | 'current'>('terminal');
  const [settled, setSettled] = useState<Partial<Record<ValuationSymbol, number>>>({});
  const [errors, setErrors] = useState<Partial<Record<ValuationSymbol, boolean>>>({});
  const [revision, setRevision] = useState(0);
  const [shortYears, setShortYears] = useState<ValuationYears>(3);
  const [longYears, setLongYears] = useState<ValuationYears>(30);
  const [replayMonth, setReplayMonth] = useState('');
  const loading = settled[symbol] !== revision;
  const displayFailed = displayErrors[symbol];
  useEffect(() => {
    const controller = new AbortController();
    let pending = false, lastCheck = 0;
    function accept(payload: IndexValuation, fromArchive: boolean) {
      if (controller.signal.aborted || !validPayload(payload, symbol)) return;
      setArchive(cache => {
        const prior = cache[symbol];
        if (prior && fromArchive) return { ...cache, [symbol]: {
          ...prior, trailing: retainHistory(payload.trailing, prior.trailing), forward: retainHistory(payload.forward, prior.forward),
          dailyTrailing: prior.dailyTrailing ? retainHistory(payload.dailyTrailing, prior.dailyTrailing) : payload.dailyTrailing,
        } };
        return { ...cache, [symbol]: { ...payload, trailing: retainHistory(prior?.trailing, payload.trailing), forward: retainHistory(prior?.forward, payload.forward),
          dailyTrailing: payload.dailyTrailing ? retainHistory(prior?.dailyTrailing, payload.dailyTrailing) : prior?.dailyTrailing } };
      });
    }
    async function refresh() {
      if (pending || controller.signal.aborted) return;
      pending = true; lastCheck = Date.now();
      try {
        const response = await dataFetch(`/api/valuation?symbol=${symbol}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const payload = await response.json() as IndexValuation;
        if (!validPayload(payload, symbol)) throw new Error();
        accept(payload, false);
        if (!controller.signal.aborted) setErrors(prior => ({ ...prior, [symbol]: false }));
      } catch { if (!controller.signal.aborted) setErrors(prior => ({ ...prior, [symbol]: true })); }
      finally { pending = false; if (!controller.signal.aborted) setSettled(prior => ({ ...prior, [symbol]: revision })); }
    }
    void dataFetch(indices[symbol].archive, { signal: controller.signal }).then(response => response.ok ? response.json() : null).then(value => { if (value) accept(value as IndexValuation, true); }).catch(() => {});
    void refresh();
    const checkVisible = () => { if (autoRefresh && !document.hidden && Date.now() - lastCheck >= 15 * 60000) void refresh(); };
    const interval = autoRefresh ? setInterval(checkVisible, 15 * 60000) : undefined;
    document.addEventListener('visibilitychange', checkVisible);
    const onPublished = () => { if (autoRefresh && !document.hidden) void refresh(); };
    if (archiveMode) window.addEventListener(DATA_UPDATED_EVENT, onPublished);
    return () => { controller.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', checkVisible); window.removeEventListener(DATA_UPDATED_EVENT, onPublished); };
  }, [symbol, autoRefresh, revision]);

  useEffect(() => {
    if (view !== 'monthly') return;
    const controller = new AbortController();
    async function refreshDisplay() {
      try {
        const track = await fetchForwardDisplay(symbol, controller.signal);
        if (controller.signal.aborted) return;
        setDisplayTracks(prior => ({ ...prior, [symbol]: track }));
        setDisplayErrors(prior => ({ ...prior, [symbol]: false }));
      } catch { if (!controller.signal.aborted) setDisplayErrors(prior => ({ ...prior, [symbol]: true })); }
    }
    void refreshDisplay();
    const interval = autoRefresh ? setInterval(() => { if (!document.hidden) void refreshDisplay(); }, 15 * 60000) : undefined;
    return () => { controller.abort(); clearInterval(interval); };
  }, [view, symbol, revision, autoRefresh]);

  const index = indices[symbol];
  const record = archive[symbol];
  const archiveDay = record ? [record.trailing.history.at(-1)?.date, record.forward.history.at(-1)?.date, record.dailyTrailing?.history.at(-1)?.date].filter((date): date is string => !!date).sort().at(-1) : undefined;
  const marketDay = archiveMode ? archiveDay ?? null : valuationQuoteDay(new Date().toISOString());
  const onlineFailed = Boolean(errors[symbol]);
  const allocation = useMemo(() => record && marketDay && !replayMonth
    ? evaluateValuationAllocation(onlineFailed ? { ...record, stale: true } : record, marketDay)
    : null, [record, marketDay, replayMonth, onlineFailed]);
  const indexSeries = series.find(item => item.symbol === symbol);
  const priceMonths = useMemo(() => {
    const history = series.find(item => item.symbol === symbol)?.history ?? [];
    return monthlyObservations(history.map(row => ({ date: row.date, value: row.close })));
  }, [series, symbol]);
  const lastClose = priceMonths.at(-1);
  const quote = indexSeries?.quote;
  const quoteDay = quote && quote.symbol === symbol && Number.isFinite(quote.value) && quote.value > 0 ? valuationQuoteDay(quote.asOf) : null;
  const displayQuote = !replayMonth && quote && quoteDay && (!lastClose || quoteDay >= lastClose.date) ? quote : undefined;
  const provisional = displayQuote && quoteDay && (!lastClose || quoteDay > lastClose.date) ? { date: quoteDay, value: displayQuote.value } : null;
  const plotPrices = provisional ? [...priceMonths.filter(row => row.date.slice(0, 7) !== provisional.date.slice(0, 7)), provisional] : priceMonths;
  const terminal = displayTracks[symbol];
  const peMonthLists = useMemo(() => {
    const trailing = record?.trailing.history ?? [], forward = record?.forward.history ?? [];
    return { trailing: monthlyObservations(trailing), native: monthlyObservations(forward), terminal: monthlyObservations(terminal?.history ?? []) };
  }, [record, terminal]);
  const latest = [lastClose?.date, provisional?.date, peMonthLists.trailing.at(-1)?.date, peMonthLists.native.at(-1)?.date, peMonthLists.terminal.at(-1)?.date,
    record?.trailing.reference?.date, record?.forward.reference?.date].filter((date): date is string => Boolean(date)).sort().at(-1) ?? new Date().toISOString().slice(0, 10);
  const cutoff = monthCutoff(replayMonth, latest);
  const trailing = peMonthLists.trailing.filter(row => row.date <= cutoff);
  const terminalRows = peMonthLists.terminal.filter(row => row.date <= cutoff);
  const nativeRows = peMonthLists.native.filter(row => row.date <= cutoff);
  const useTerminal = forwardMode === 'terminal' && !!terminal;
  const forwardTrack = useTerminal ? terminal : record?.forward;
  const forward = useTerminal ? terminalRows : nativeRows;
  const nativeLatest = nativeRows.at(-1);
  const canCompareMethods = !!(nativeLatest && terminal && terminalRows.length &&
    record?.forward.id !== terminal.id && monthNumber(cutoff) - monthNumber(nativeLatest.date) <= 1);
  const crossWindows = canCompareMethods ? [longYears, shortYears].map(years => priorValuationWindow(
    terminalRows, nativeLatest, years, terminal?.comparison, terminal?.frequency === 'quarterly' ? 3 : 1,
  )) : [];
  const lines: ValuationLine[] = [
    { key: 'price', label: `${index.name}指数`, rows: plotPrices, cadence: 1, provisionalDate: provisional?.date },
    { key: 'trailing', label: '滚动市盈率', rows: trailing, cadence: record?.trailing.frequency === 'quarterly' ? 3 : 1, snapshots: record?.trailing.comparison === 'snapshots' },
    { key: 'forward', label: '远期市盈率', rows: forward, cadence: forwardTrack?.frequency === 'quarterly' ? 3 : 1, snapshots: forwardTrack?.comparison === 'snapshots' },
  ];
  const readableWarnings = record?.warnings ?? [];
  const showStatic = !replayMonth && !terminal && displayFailed;
  const originalUrl = symbol === 'SPX' ? 'https://historyofmarket.com/sp500/forward-pe/' : 'https://historyofmarket.com/nasdaq/ndx-forward-pe/';
  const quoteBlock = !replayMonth && (displayQuote || lastClose) && <div className={styles.indexQuote}>
    <strong>指数 {(displayQuote?.value ?? lastClose?.value)?.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 点</strong>
    {displayQuote ? <><span>{displayQuote.asOf.length === 10 ? `${displayQuote.asOf} 美股收盘` : `${beijingTime(displayQuote.asOf)} 北京时间 · 美股交易日 ${quoteDay}`}</span>
      <span>{displayQuote.delayLabel}{provisional && ' · 待日线归档'}</span><a href={displayQuote.sourceUrl} target="_blank" rel="noreferrer">{displayQuote.source} ↗</a></> :
      <span>{lastClose?.date} · 已归档收盘</span>}
  </div>;
  return <section className={styles.panel} id="index-valuations" aria-label="美股指数估值">
    <header className={styles.heading}><div><h3>指数估值与历史百分位</h3><p>{archiveMode ? "查看后台每日检查后发布的市盈率观测，并按月回看长期估值百分位。" : "查看最新市盈率和每日走势，或按月回看长期估值百分位。"}</p></div>
      <button type="button" className={styles.refresh} onClick={() => setRevision(value => value + 1)} disabled={loading}>{loading ? '正在读取估值' : archiveMode ? '检查最新数据' : '更新估值'}</button>
    </header>
    <div className={styles.marketTabs} role="group" aria-label="选择估值指数">{(Object.keys(indices) as ValuationSymbol[]).map(key => <button key={key} type="button" aria-pressed={key === symbol} onClick={() => setSymbol(key)}>{indices[key].name}估值</button>)}</div>
    <div className={styles.viewTabs} role="group" aria-label="选择估值数据频率">
      <button type="button" aria-pressed={view === 'daily'} onClick={() => { setView('daily'); setReplayMonth(''); }}>{archiveMode ? '每日观测' : '每日最新'}</button>
      <button type="button" aria-pressed={view === 'monthly'} onClick={() => setView('monthly')}>月度历史</button>
    </div>
    {view === 'daily' && <>
      {quoteBlock}
      <ValuationDaily key={symbol} record={record} series={indexSeries} asOf={marketDay ?? ''} />
    </>}
    {allocation && <ValuationAllocation decision={allocation} symbol={symbol} archiveReference={archiveMode} />}
    {view === 'monthly' && <>
      <div className={styles.settings}>
        <label>长期窗口 <select value={longYears} onChange={e => setLongYears(Number(e.target.value) as ValuationYears)}>{[10,30].map(year => <option value={year} key={year}>{year}年</option>)}</select></label>
        <label>近期窗口 <select value={shortYears} onChange={e => setShortYears(Number(e.target.value) as ValuationYears)}>{[1,3,5].map(year => <option value={year} key={year}>{year}年</option>)}</select></label>
        <label>历史回看 <input aria-label="估值回看月份" type="month" value={replayMonth} max={latest.slice(0, 7)} onChange={e => setReplayMonth(e.target.value)} onInput={e => setReplayMonth(e.currentTarget.value)} /></label>
        {replayMonth && <button type="button" onClick={() => setReplayMonth('')}>回到最新</button>}
      </div>
      <div className={styles.asOf}><strong>{index.name} · {replayMonth ? `${cutoff.slice(0,7)} 历史回看` : '最近估值'}</strong><span>截至 {cutoff}</span></div>
      {quoteBlock}
      {(terminal || displayFailed) ? <label className={styles.methodSelect}>远期数据口径
        <select value={useTerminal ? 'terminal' : 'current'} onChange={event => setForwardMode(event.target.value as 'terminal' | 'current')}>
          {terminal && <option value="terminal">历史终端一致预期</option>}<option value="current">日度持仓加权估算</option>
        </select>
        {displayFailed && <small>{terminal ? '来源本轮未更新，使用本页已读取的序列。' : '历史一致预期需从来源加载，本次可查看日度估算。'}</small>}
      </label> : <p className={styles.sourceProgress}>正在读取历史终端一致预期…</p>}
      {record && forwardTrack ? <div className={styles.cards}>
        <PeCard label="滚动市盈率" track={record.trailing} allRows={trailing} cutoff={cutoff} shortYears={shortYears} longYears={longYears} />
        <PeCard label="远期市盈率" track={forwardTrack} allRows={forward} cutoff={cutoff} shortYears={shortYears} longYears={longYears} independent={
          useTerminal && nativeLatest && <div className={styles.reference}><strong>日度持仓估算 {multiple(nativeLatest.value)}</strong><span>{nativeLatest.date} · {record.forward.basis}</span></div>
        } extra={
          canCompareMethods && nativeLatest ? <div className={styles.cross}>
            <strong>跨口径近似参照</strong><p>用 {nativeLatest.date} 的日度估算 {multiple(nativeLatest.value)}，对照此前终端一致预期样本。两者的预测及加权方法有差异。</p>
              {crossWindows.map(item => <p key={item.years}>近{item.years}年 · {item.percentile === null ? '可比历史不足' : `第 ${item.percentile.toFixed(1)} 百分位，${percent(item.higherPct)} 的样本倍数更高`}<small>{item.count} 个历史观测月{item.first && item.last ? ` · ${item.first.slice(0,7)} 至 ${item.last.slice(0,7)}` : ''}</small></p>)}
          </div> : undefined
        } />
      </div> : <p className={styles.empty}>{loading ? '正在读取估值历史…' : '暂未取得该指数的估值序列。'}</p>}
      {showStatic && <ValuationSummary symbol={symbol} showTrailing={false} showForward longYears={longYears} shortYears={shortYears} autoRefresh={autoRefresh} revision={revision} />}
      <ValuationChart key={symbol} name={index.name} lines={lines} end={cutoff} />
      {showStatic && <details className={styles.archiveChart} open>
        <summary>{index.name} · 近30年三线归档图</summary>
        <p>远期历史直连暂不可用，可对照下方同站归档图。图内标有各线覆盖期和归档日期。</p>
        <a href={assetUrl(`/data/valuation-chart-${symbol}.svg`)} target="_blank" rel="noreferrer" title="打开原图">
          {/* eslint-disable-next-line @next/next/no-img-element -- Serve the small vector archive directly so its text stays sharp on zoom. */}
          <img src={assetUrl(`/data/valuation-chart-${symbol}.svg`)} width="780" height="456" alt={`${index.name}近30年指数、滚动与远期市盈率归档图，点选可打开原图`} />
        </a>
        <a href={originalUrl} target="_blank" rel="noreferrer">远期市盈率来源 · History of Market ↗</a>
      </details>}
    </>}
    {record && <details className={styles.details} id="valuation-methods"><summary>估值口径、来源与样本覆盖</summary>
      <p>每日最新按来源披露日期绘图。月度历史中每月最多计入一次，避免近期密集的日线在长期分位中占过高权重。纳指滚动市盈率可使用来源周观测的月均值，具体计算见各序列口径。中位数和百分位取自观察月份之前的样本。相同倍数取中间排名。若没有同值，第90百分位表示约10%的历史样本市盈率更高。</p>
      <p>每个窗口列出实际起止月和样本数。连续月度样本至少12个月，季度样本至少4期，且实际覆盖区间内至少有75%的应有观测。零散披露仅展示数据点。历史回看可受到数据源事后修订影响。</p>
      <p>月度历史按月对齐。每月可能对应不同的指数交易日与盈利数据发布日期。悬浮读数列出各自日期。{archiveMode ? "后台每日检查估值来源，发布后页面自动读取；PE 是否产生新值以来源日期为准，不是每分钟变化的报价。历史终端远期曲线按来源许可仅在浏览器按需加载，无法加载时展示归档图及统计。" : "页面开启自动更新时，每15分钟检查估值来源，服务端缓存最长1小时。"}</p>
      <div className={styles.sources}>{record.dailyTrailing && <SourceDetails key={symbol + '-daily-ttm'} label="日度滚动市盈率口径" track={record.dailyTrailing} cutoff={cutoff} replay={!!replayMonth} />}<SourceDetails key={`${symbol}-trailing`} label="长期滚动市盈率口径" track={record.trailing} cutoff={cutoff} replay={!!replayMonth} /><SourceDetails key={`${symbol}-forward`} label="远期日度估算口径" track={record.forward} cutoff={cutoff} replay={!!replayMonth} />{terminal && <SourceDetails key={`${symbol}-terminal`} label="历史终端一致预期口径" track={terminal} cutoff={cutoff} replay={!!replayMonth} />}</div>
    </details>}
    <div className={styles.status} aria-live="polite">{errors[symbol] && <p>{archiveMode ? "估值归档读取暂未成功，当前展示已有观测及其原始日期。" : "在线估值来源暂不可用，当前展示已有观测及其原始日期。"}</p>}{readableWarnings.map(note => <p key={note}>{note}</p>)}{record && <small>本批数据获取于 {beijingTime(record.fetchedAt)} 北京时间</small>}</div>
  </section>;
}
