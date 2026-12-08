/**
 * Price-index / implied-volatility research. Daily histories contain finalized
 * observations only. A volatility close can trigger a trade no earlier than
 * the NEXT available benchmark close; it never buys the signal day's close.
 */
export type DailyPrice = { date: string; close: number; open?: number | null };
export const VOLATILITY_HORIZONS = [21, 63, 126, 252] as const;
export type VolatilityHorizon = typeof VOLATILITY_HORIZONS[number];
export type VolatilityRule = 'cross_up' | 'cross_down' | 'peak_pullback';
export type PairPoint = {
  date: string; equityClose: number; volatilityClose: number;
  equityNormalized: number; volatilityNormalized: number;
  equityDrawdown: number; volatilityDrawdown: number;
  equityReturn1: number | null; volatilityChange1: number | null;
  rollingCorrelation: number | null;
  volatilityChange5Pct: number | null; volatilitySlope5: number | null;
  volatilityAcceleration5: number | null; retreat20Pct: number | null;
  floor20ChangePct: number | null; decliningCloses2: boolean | null;
};
export type PairOptions = { startDate?: string; endDate?: string; years?: number; correlationWindow?: number };
export type VolatilityPairModel = {
  points: PairPoint[]; equity: DailyPrice[]; volatility: DailyPrice[];
  coverage: { start: string | null; end: string | null; years: number; count: number; requestedYears: number; fullRequestedHistory: boolean };
  stats: { equityReturn: number | null; equityMaxDrawdown: number | null; volatilityMin: number | null; volatilityMax: number | null; correlation: number | null };
  warnings: string[];
};
export type ForwardOutcome = { exitDate: string; gross: number; net: number; maxAdverse: number };
export type VolatilityEvent = {
  signalDate: string; signalLevel: number; priorLevel: number;
  signalIndex: number; entryIndex: number | null;
  entryDate: string | null; entryPrice: number | null; rule: VolatilityRule;
  forward: Record<VolatilityHorizon, ForwardOutcome | null>;
};
export type ForwardStats = { n: number; mean: number | null; median: number | null; winRate: number | null; q10: number | null; q90: number | null; worst: number | null; best: number | null };
export type BacktestOptions = { rule: VolatilityRule; threshold: number; holdingDays?: VolatilityHorizon; costBps?: number; cooldownDays?: number; pullbackPct?: number; peakLookback?: number; declineDays?: number };
export type ResolvedBacktestOptions = Required<BacktestOptions>;
export type ResearchTrade = {
  signalDate: string; entryDate: string; exitDate: string | null;
  entryPrice: number; exitPrice: number | null;
  gross: number; net: number; status: 'closed' | 'open';
  markDate: string; markPrice: number;
};
export type EquityPoint = { date: string; strategy: number; benchmark: number; strategyDrawdown: number; benchmarkDrawdown: number };
export type VolatilityBacktest = {
  events: VolatilityEvent[];
  forwardStats: Record<VolatilityHorizon, ForwardStats>;
  unconditionalStats: Record<VolatilityHorizon, ForwardStats>;
  trades: ResearchTrade[]; equityCurve: EquityPoint[];
  annualReturns: { year: number; strategy: number; benchmark: number; startDate: string; endDate: string; partial: boolean }[];
  summary: {
    tradeCount: number; closedTrades: number; openTrades: number;
    strategyReturn: number | null; benchmarkReturn: number | null;
    strategyCagr: number | null; benchmarkCagr: number | null;
    strategyMaxDrawdown: number | null; benchmarkMaxDrawdown: number | null;
    exposurePct: number | null; startDate: string | null; endDate: string | null; years: number;
  };
  options: ResolvedBacktestOptions; warnings: string[];
};

const DAY = 86_400_000;
const validDate = (date: unknown): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive = (value: unknown): value is number => finite(value) && value > 0;
const yearSpan = (start: string, end: string) => Math.max(0, (Date.parse(end) - Date.parse(start)) / DAY / 365.25);
const horizons = <T>(fn: (horizon: VolatilityHorizon) => T) => Object.fromEntries(VOLATILITY_HORIZONS.map(h => [h, fn(h)])) as Record<VolatilityHorizon, T>;

function cleanRows(input: DailyPrice[]): { rows: DailyPrice[]; rejected: number } {
  const map = new Map<string, DailyPrice>();
  let rejected = 0;
  for (const row of input) {
    if (!validDate(row?.date) || !positive(row?.close) || map.has(row.date)) { rejected++; continue; }
    map.set(row.date, { date: row.date, close: row.close, ...(positive(row.open) ? { open: row.open } : {}) });
  }
  return { rows: [...map.values()].sort((a, b) => a.date.localeCompare(b.date)), rejected };
}

export function pearsonCorrelation(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < 3 || a.some(v => !finite(v)) || b.some(v => !finite(v))) return null;
  const meanA = a.reduce((sum, value) => sum + value, 0) / a.length;
  const meanB = b.reduce((sum, value) => sum + value, 0) / b.length;
  let covariance = 0, varianceA = 0, varianceB = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i] - meanA, dy = b[i] - meanB;
    covariance += dx * dy; varianceA += dx * dx; varianceB += dy * dy;
  }
  if (varianceA <= 0 || varianceB <= 0) return null;
  return Math.max(-1, Math.min(1, covariance / Math.sqrt(varianceA * varianceB)));
}

function quantile(values: number[], probability: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), index = (sorted.length - 1) * probability;
  const left = Math.floor(index), right = Math.ceil(index);
  return sorted[left] + (sorted[right] - sorted[left]) * (index - left);
}

function levelWindow(equity: DailyPrice[], volatility: Map<string, number>, lastIndex: number, count: number): number[] | null {
  if (lastIndex - count + 1 < 0) return null;
  const values: number[] = [];
  for (let index = lastIndex - count + 1; index <= lastIndex; index++) {
    const value = volatility.get(equity[index].date);
    if (value === undefined) return null;
    values.push(value);
  }
  return values;
}

function linearSlope(values: number[]): number | null {
  if (values.length < 2) return null;
  const centerX = (values.length - 1) / 2, centerY = values.reduce((sum, value) => sum + value, 0) / values.length;
  let numerator = 0, denominator = 0;
  for (let index = 0; index < values.length; index++) {
    numerator += (index - centerX) * (values[index] - centerY);
    denominator += (index - centerX) ** 2;
  }
  return numerator / denominator;
}

function trailingDiagnostics(equity: DailyPrice[], volatility: Map<string, number>, index: number): Pick<PairPoint, 'volatilityChange5Pct' | 'volatilitySlope5' | 'volatilityAcceleration5' | 'retreat20Pct' | 'floor20ChangePct' | 'decliningCloses2'> {
  const six = levelWindow(equity, volatility, index, 6), five = levelWindow(equity, volatility, index, 5);
  const priorFive = levelWindow(equity, volatility, index - 5, 5);
  const twenty = levelWindow(equity, volatility, index, 20), priorTwenty = levelWindow(equity, volatility, index - 20, 20);
  const three = levelWindow(equity, volatility, index, 3);
  const slope = five ? linearSlope(five) : null, priorSlope = priorFive ? linearSlope(priorFive) : null;
  return {
    volatilityChange5Pct: six ? (six[5] / six[0] - 1) * 100 : null,
    volatilitySlope5: slope,
    volatilityAcceleration5: slope !== null && priorSlope !== null ? slope - priorSlope : null,
    retreat20Pct: twenty ? (1 - twenty.at(-1)! / Math.max(...twenty)) * 100 : null,
    floor20ChangePct: twenty && priorTwenty ? (Math.min(...twenty) / Math.min(...priorTwenty) - 1) * 100 : null,
    decliningCloses2: three ? three[2] < three[1] && three[1] < three[0] : null,
  };
}

export function summarizeForwardReturns(input: Array<number | null>): ForwardStats {
  const values = input.filter(finite);
  return {
    n: values.length,
    mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    median: quantile(values, .5),
    winRate: values.length ? values.filter(value => value > 0).length / values.length * 100 : null,
    q10: quantile(values, .1), q90: quantile(values, .9),
    worst: values.length ? Math.min(...values) : null,
    best: values.length ? Math.max(...values) : null,
  };
}

/** Exact-date intersection. Missing volatility dates do not alter the benchmark calendar. */
export function alignVolatilityPair(volatilityRows: DailyPrice[], equityRows: DailyPrice[], options: PairOptions = {}): VolatilityPairModel {
  const cleanV = cleanRows(volatilityRows), cleanE = cleanRows(equityRows);
  const volMap = new Map(cleanV.rows.map(row => [row.date, row]));
  const common = cleanE.rows.filter(row => volMap.has(row.date));
  const requestedYears = finite(options.years) && options.years! > 0 ? Math.min(100, options.years!) : 30;
  const maximumEnd = common.at(-1)?.date;
  const requestedEnd = validDate(options.endDate) ? options.endDate : maximumEnd;
  const end = maximumEnd && requestedEnd ? (maximumEnd < requestedEnd ? maximumEnd : requestedEnd) : null;
  let requestedStart: string | null = null;
  if (end) {
    const start = new Date(`${end}T00:00:00Z`);
    // Calendar years rather than a presumed 252-day trading year determine coverage.
    const wholeYears = Math.floor(requestedYears), remainingDays = Math.round((requestedYears - wholeYears) * 365.25);
    start.setUTCFullYear(start.getUTCFullYear() - wholeYears);
    start.setUTCDate(start.getUTCDate() - remainingDays);
    requestedStart = validDate(options.startDate) ? options.startDate : start.toISOString().slice(0, 10);
  }
  const selected = common.filter(row => end && requestedStart && row.date >= requestedStart && row.date <= end);
  const actualStart = selected[0]?.date ?? null, actualEnd = selected.at(-1)?.date ?? null;
  const equity = cleanE.rows.filter(row => actualStart && actualEnd && row.date >= actualStart && row.date <= actualEnd);
  const volatility = cleanV.rows.filter(row => actualStart && actualEnd && row.date >= actualStart && row.date <= actualEnd);
  const equityIndex = new Map(equity.map((row, index) => [row.date, index]));
  const volatilityLevels = new Map(volatility.map(row => [row.date, row.close]));
  const returns: number[] = [], changes: number[] = [];
  const correlationWindow = Math.max(3, Math.min(504, Math.round(options.correlationWindow ?? 63)));
  let equityPeak = 0, volPeak = 0;
  // Equity drawdown uses EVERY benchmark close, including dates without volatility.
  const equityDrawdowns = new Map<string, number>();
  for (const row of equity) {
    equityPeak = Math.max(equityPeak, row.close);
    equityDrawdowns.set(row.date, (row.close / equityPeak - 1) * 100);
  }
  const baseEquity = selected[0]?.close, baseVolatility = selected.length ? volMap.get(selected[0].date)!.close : null;
  const points: PairPoint[] = selected.map(row => {
    const volatilityClose = volMap.get(row.date)!.close;
    volPeak = Math.max(volPeak, volatilityClose);
    const index = equityIndex.get(row.date)!;
    const priorEquity = index > 0 ? equity[index - 1] : undefined;
    const priorVolatility = priorEquity ? volMap.get(priorEquity.date) : undefined;
    const equityReturn1 = priorEquity && priorVolatility ? (row.close / priorEquity.close - 1) * 100 : null;
    const volatilityChange1 = priorVolatility ? volatilityClose - priorVolatility.close : null;
    if (equityReturn1 !== null && volatilityChange1 !== null) { returns.push(equityReturn1); changes.push(volatilityChange1); }
    return {
      date: row.date, equityClose: row.close, volatilityClose,
      equityNormalized: row.close / baseEquity! * 100,
      volatilityNormalized: volatilityClose / baseVolatility! * 100,
      equityDrawdown: equityDrawdowns.get(row.date)!, volatilityDrawdown: (volatilityClose / volPeak - 1) * 100,
      equityReturn1, volatilityChange1,
      rollingCorrelation: equityReturn1 !== null && returns.length >= correlationWindow ? pearsonCorrelation(returns.slice(-correlationWindow), changes.slice(-correlationWindow)) : null,
      ...trailingDiagnostics(equity, volatilityLevels, index),
    };
  });
  const missingDates = equity.length - points.length;
  const fullRequestedHistory = !!actualStart && !!requestedStart && Date.parse(actualStart) - Date.parse(requestedStart) <= 14 * DAY && selected.length >= Math.max(2, requestedYears * 200);
  return {
    points, equity, volatility,
    coverage: { start: actualStart, end: actualEnd, years: actualStart && actualEnd ? yearSpan(actualStart, actualEnd) : 0, count: points.length, requestedYears, fullRequestedHistory },
    stats: {
      equityReturn: equity.length ? (equity.at(-1)!.close / equity[0].close - 1) * 100 : null,
      equityMaxDrawdown: equityDrawdowns.size ? Math.min(...equityDrawdowns.values()) : null,
      volatilityMin: points.length ? Math.min(...points.map(p => p.volatilityClose)) : null,
      volatilityMax: points.length ? Math.max(...points.map(p => p.volatilityClose)) : null,
      correlation: pearsonCorrelation(returns, changes),
    },
    warnings: [
      '仅使用两条序列共同日期绘制对照，不填补缺失值；持有期按股票指数的有效日线计数。',
      '相关性比较股票指数日收益与恐慌指数日点数变化；相关不代表因果，也不保证后续走势。',
      ...(!fullRequestedHistory && actualStart && requestedYears < 100 ? [`实际共同历史始于 ${actualStart}，未完整覆盖所选 ${requestedYears} 年日线，不以模拟或其他指数补齐。`] : []),
      ...(missingDates > 0 ? [`区间内有 ${missingDates} 个股票指数日期缺少恐慌指数；这些日期不产生信号，但仍计入价格持有期。`] : []),
      ...(cleanV.rejected + cleanE.rejected > 0 ? [`已排除 ${cleanV.rejected + cleanE.rejected} 条无效日期、非正数值或重复记录。`] : []),
    ],
  };
}

function normalizeOptions(input: BacktestOptions): { value: ResolvedBacktestOptions; warnings: string[] } {
  const threshold = positive(input.threshold) ? input.threshold : 20;
  const costBps = finite(input.costBps) ? Math.max(0, Math.min(1000, input.costBps!)) : 6;
  const holdingDays = VOLATILITY_HORIZONS.includes(input.holdingDays as VolatilityHorizon) ? input.holdingDays! : 63;
  const cooldownDays = finite(input.cooldownDays) ? Math.max(0, Math.min(2520, Math.round(input.cooldownDays!))) : 0;
  const rule = input.rule === 'cross_down' || input.rule === 'peak_pullback' ? input.rule : 'cross_up';
  const pullbackPct = finite(input.pullbackPct) && input.pullbackPct! > 0 && input.pullbackPct! < 100 ? input.pullbackPct! : 20;
  const peakLookback = finite(input.peakLookback) ? Math.min(252, Math.max(3, Math.round(input.peakLookback!))) : 20;
  const declineDays = finite(input.declineDays) ? Math.min(20, Math.max(1, Math.round(input.declineDays!))) : 2;
  return { value: { threshold, costBps, holdingDays, cooldownDays, rule, pullbackPct, peakLookback, declineDays }, warnings: [
    ...(!positive(input.threshold) ? ['阈值输入无效，暂按 20 计算。'] : []),
    ...(input.costBps !== undefined && input.costBps !== costBps ? ['成本超出 0–1000bp 可研究范围，已限制到边界。'] : []),
    ...(input.pullbackPct !== undefined && input.pullbackPct !== pullbackPct ? ['回落比例须大于 0% 且小于 100%，暂按 20% 计算。'] : []),
  ] };
}

function peakPullbackQualified(equity: DailyPrice[], volatility: Map<string, number>, index: number, options: ResolvedBacktestOptions): boolean | null {
  const peakWindow = levelWindow(equity, volatility, index, options.peakLookback);
  const confirmations = levelWindow(equity, volatility, index, options.declineDays + 1);
  if (!peakWindow || !confirmations) return null;
  const peak = Math.max(...peakWindow), current = peakWindow.at(-1)!;
  const falling = confirmations.slice(1).every((value, i) => value < confirmations[i]);
  return peak >= options.threshold && (1 - current / peak) * 100 >= options.pullbackPct - 1e-10 && falling;
}

function calculateOutcome(equity: DailyPrice[], entryIndex: number, horizon: number, fee: number): ForwardOutcome | null {
  const entry = equity[entryIndex], exit = equity[entryIndex + horizon];
  if (!entry || !exit) return null;
  const ratio = exit.close / entry.close;
  return {
    exitDate: exit.date, gross: (ratio - 1) * 100, net: (ratio * (1 - fee) - 1) * 100,
    maxAdverse: (Math.min(...equity.slice(entryIndex, entryIndex + horizon + 1).map(row => row.close)) / entry.close - 1) * 100,
  };
}

/**
 * Event returns may overlap. The separate simulated strategy has one position
 * at a time and ignores signals observed before the previous position exits.
 * Both sides' total fee is conservatively prepaid ONCE at entry.
 */
export function runVolatilityBacktest(model: VolatilityPairModel, input: BacktestOptions): VolatilityBacktest {
  const normalized = normalizeOptions(input), options = normalized.value;
  const { equity } = model;
  const fee = options.costBps / 10_000;
  const volatility = new Map(model.volatility.map(row => [row.date, row.close]));
  const events: VolatilityEvent[] = [];
  let lastSignalIndex = -Infinity;
  for (let index = 1; index < equity.length; index++) {
    const prior = volatility.get(equity[index - 1].date), current = volatility.get(equity[index].date);
    // Do not infer a crossing across missing volatility observations.
    if (prior === undefined || current === undefined) continue;
    const triggered = options.rule === 'peak_pullback'
      ? peakPullbackQualified(equity, volatility, index, options) === true && peakPullbackQualified(equity, volatility, index - 1, options) === false
      : options.rule === 'cross_up' ? prior <= options.threshold && current > options.threshold : prior > options.threshold && current <= options.threshold;
    if (!triggered || index - lastSignalIndex < options.cooldownDays) continue;
    lastSignalIndex = index;
    const entry = equity[index + 1];
    events.push({
      signalDate: equity[index].date, signalLevel: current, priorLevel: prior,
      signalIndex: index, entryIndex: entry ? index + 1 : null,
      entryDate: entry?.date ?? null, entryPrice: entry?.close ?? null, rule: options.rule,
      forward: horizons(h => entry ? calculateOutcome(equity, index + 1, h, fee) : null),
    });
  }
  const forwardStats = horizons(h => summarizeForwardReturns(events.map(event => event.forward[h]?.net ?? null)));
  const unconditionalStats = horizons(h => summarizeForwardReturns(equity.map((_, index) => index + 1 + h < equity.length ? (equity[index + 1 + h].close / equity[index + 1].close * (1 - fee) - 1) * 100 : null)));
  const selected: Array<{ event: VolatilityEvent; entryIndex: number; exitIndex: number | null }> = [];
  let occupiedUntil = -1;
  for (const event of events) {
    if (event.entryIndex === null || event.signalIndex < occupiedUntil) continue;
    const proposedExit = event.entryIndex + options.holdingDays;
    const exitIndex = proposedExit < equity.length ? proposedExit : null;
    selected.push({ event, entryIndex: event.entryIndex, exitIndex });
    occupiedUntil = exitIndex ?? Infinity;
  }
  const trades: ResearchTrade[] = selected.map(trade => {
    const entry = equity[trade.entryIndex], mark = equity[trade.exitIndex ?? equity.length - 1];
    const ratio = mark.close / entry.close;
    return {
      signalDate: trade.event.signalDate, entryDate: entry.date,
      exitDate: trade.exitIndex !== null ? mark.date : null,
      entryPrice: entry.close, exitPrice: trade.exitIndex !== null ? mark.close : null,
      gross: (ratio - 1) * 100, net: (ratio * (1 - fee) - 1) * 100,
      status: trade.exitIndex === null ? 'open' : 'closed', markDate: mark.date, markPrice: mark.close,
    };
  });
  const entries = new Map(selected.map(trade => [trade.entryIndex, trade]));
  let cash = 100, units = 0, currentExit: number | null = null;
  let strategyPeak = 100, benchmarkPeak = 100, exposureIntervals = 0;
  const base = equity[0]?.close;
  const equityCurve: EquityPoint[] = equity.map((row, index) => {
    if (units > 0) {
      exposureIntervals++;
      if (currentExit === index) { cash = units * row.close; units = 0; currentExit = null; }
    }
    const entry = entries.get(index);
    if (entry) { units = cash * (1 - fee) / row.close; cash = 0; currentExit = entry.exitIndex; }
    const strategy = units > 0 ? units * row.close : cash;
    const benchmark = row.close / base! * 100;
    strategyPeak = Math.max(strategyPeak, strategy); benchmarkPeak = Math.max(benchmarkPeak, benchmark);
    return { date: row.date, strategy, benchmark, strategyDrawdown: (strategy / strategyPeak - 1) * 100, benchmarkDrawdown: (benchmark / benchmarkPeak - 1) * 100 };
  });
  const first = equityCurve[0], last = equityCurve.at(-1), years = first && last ? yearSpan(first.date, last.date) : 0;
  const annualReturns: VolatilityBacktest['annualReturns'] = [];
  let previousYearEnd = first;
  for (const year of [...new Set(equityCurve.map(point => Number(point.date.slice(0, 4))))]) {
    const points = equityCurve.filter(point => Number(point.date.slice(0, 4)) === year), yearEnd = points.at(-1)!;
    if (!previousYearEnd) continue;
    const isFirst = year === Number(first.date.slice(0, 4)), isLast = year === Number(last!.date.slice(0, 4));
    annualReturns.push({ year, strategy: (yearEnd.strategy / previousYearEnd.strategy - 1) * 100, benchmark: (yearEnd.benchmark / previousYearEnd.benchmark - 1) * 100, startDate: previousYearEnd.date, endDate: yearEnd.date, partial: (isFirst && first.date.slice(5) > '01-07') || (isLast && last!.date.slice(5) < '12-24') });
    previousYearEnd = yearEnd;
  }
  return {
    events, forwardStats, unconditionalStats, trades, equityCurve, annualReturns, options,
    summary: {
      tradeCount: trades.length, closedTrades: trades.filter(trade => trade.status === 'closed').length, openTrades: trades.filter(trade => trade.status === 'open').length,
      strategyReturn: last ? last.strategy - 100 : null, benchmarkReturn: last ? last.benchmark - 100 : null,
      strategyCagr: last && years > 0 ? ((last.strategy / 100) ** (1 / years) - 1) * 100 : null,
      benchmarkCagr: last && years > 0 ? ((last.benchmark / 100) ** (1 / years) - 1) * 100 : null,
      strategyMaxDrawdown: equityCurve.length ? Math.min(...equityCurve.map(point => point.strategyDrawdown)) : null,
      benchmarkMaxDrawdown: equityCurve.length ? Math.min(...equityCurve.map(point => point.benchmarkDrawdown)) : null,
      exposurePct: equity.length > 1 ? exposureIntervals / (equity.length - 1) * 100 : null,
      startDate: first?.date ?? null, endDate: last?.date ?? null, years,
    },
    warnings: [
      ...normalized.warnings,
      '视频提出加速、冲高回落和底部抬升的定性观察；这里的阈值、窗口和确认天数由本站研究设定，不是作者给出的完整交易规则。',
      '信号按日线收盘确认，下一有效股票指数日线收盘入场；持有期从入场日起计算。',
      `入场一次预扣 ${options.costBps}bp 双边总成本，退出不重复扣费；现金收益设为零，不使用杠杆。`,
      '标普500和纳斯达克100采用价格指数，未计股息再投资、基金跟踪误差、税费差异或盘中滑点。',
      '事件研究的不同日期和未来窗口可能重叠；胜率是历史样本比例，不是未来概率。',
      ...(options.rule === 'peak_pullback' ? [`仅使用截至信号日的过去 ${options.peakLookback} 个观测峰值；峰值至少 ${options.threshold}，回落至少 ${options.pullbackPct}%，连续 ${options.declineDays} 次收盘下降，条件由不满足转满足才触发。`] : []),
      '策略曲线同一时刻只持有一个指数头寸，持仓期间的信号不叠加；末日未到持有期限的头寸只按市值计价。',
      '默认申请最近30年；实际可用区间以所选范围和两条原始序列的共同日期为准。',
    ],
  };
}
