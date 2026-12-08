// @ts-expect-error Explicit extension lets the same source run under Node's native TypeScript tests.
import { FUNDS, type Fund, type Market, type Observation } from './analytics.ts';

export const HORIZONS = [5, 10, 20, 30, 60, 90] as const;
export type Horizon = typeof HORIZONS[number];
export const PAIR_THRESHOLDS = [2.09, 3.16, 4.07, 4.85, 5.9] as const;
export type PairBin = { key: string; label: string; min: number | null; max: number | null };
export const PAIR_BINS: PairBin[] = [
  { key: 'b0', label: '<2.09 pp', min: null, max: 2.09 },
  { key: 'b1', label: '2.09–3.16 pp', min: 2.09, max: 3.16 },
  { key: 'b2', label: '3.16–4.07 pp', min: 3.16, max: 4.07 },
  { key: 'b3', label: '4.07–4.85 pp', min: 4.07, max: 4.85 },
  { key: 'b4', label: '4.85–5.90 pp', min: 4.85, max: 5.9 },
  { key: 'b5', label: '≥5.90 pp', min: 5.9, max: null },
];

export type DecisionQuote = { code: string; price: number | null; nav: number | null; navDate: string | null; quoteTime: string | null; turnover?: number | null; previousClose?: number | null; changePct?: number | null; iopv?: number | null; iopvTime?: string | null };
export type DecisionPoint = Observation & {
  premium: number; median: number | null; relative: number | null;
  structural: number | null; elastic: number | null;
  delta1: number | null; delta5: number | null; relativePercentile: number | null;
  priceChange: number | null; navGrowth1y: number | null; navExcess1y: number | null;
  navAnnualized: number | null; navExcessAnnual: number | null;
  referenceTime: string | null;
  turnover: number | null; source: 'history' | 'quote';
};
export type DistributionStats = { n: number; mean: number | null; median: number | null; winRate: number | null; q10: number | null; q25: number | null; q75: number | null; q90: number | null };
export type HorizonStats = Record<Horizon, DistributionStats>;
export type HorizonValues = Record<Horizon, number | null>;
export type PairBinStats = { bin: PairBin; horizons: HorizonStats };
export type MarketPoint = { date: string; median: number; count: number };
export type MarketStats = { latest: number | null; historicalLatest: number | null; percentileValue: number | null; mean: number | null; percentile: number | null; collapse: number | null; sampleCount: number; startDate: string | null; endDate: string | null };
export type SwitchCandidate = {
  from: string; to: string; date: string; rawGap: number | null; structuralGap: number | null;
  elasticGap: number | null; sellContribution: number | null; buyContribution: number | null;
  domination: string; bin: PairBin | null; stats30: DistributionStats;
  expected30Net: number | null; costPct: number; status: 'recommended' | 'possible' | 'observe' | 'insufficient';
  reason: string; excluded: boolean;
};
export type SwitchDecision = { holding: DecisionPoint | null; target: SwitchCandidate | null; targets: SwitchCandidate[]; reason: string };
export type SwitchOpportunity = {
  date: string; from: string; to: string; rawGap: number; structuralGap: number; elasticGap: number;
  bin: PairBin; forward30: number | null; forward60: number | null; remaining30: number;
};
export type SignalType = 'A+' | 'A' | 'A-' | 'C';
export type SignalEvent = {
  id: string; code: string; type: SignalType; startDate: string; lastDate: string;
  startIndex: number; lastIndex: number; occurrences: number; active: boolean;
  relative: number; elastic: number | null; peerExcess: HorizonValues;
};
export type Episode = {
  code: string; kind: 'discount' | 'premium'; startDate: string; endDate: string | null;
  startIndex: number; endIndex: number | null; leftCensored: boolean;
  initialRelative: number | null; initialElastic: number | null;
  recovery: HorizonValues; peerExcess: HorizonValues; reversionDays: number | null;
  structuralRatchet60: number | null;
};
export type EpisodeSummary = {
  total: number; completed: number; leftCensored: number;
  recovery20: DistributionStats; recovery30: DistributionStats;
  peer20: DistributionStats; peer30: DistributionStats; peer60: DistributionStats;
};
export type EpisodeProfile = {
  code: string; episodes: Episode[]; all: EpisodeSummary; recent: EpisodeSummary; older: EpisodeSummary;
};
export type DiscountProfile = EpisodeProfile & {
  slow: boolean | null; label: string; suppressPurchase: boolean;
};
export type MiningProfile = {
  code: string; pointCount: number; episodes: Episode[]; summary: EpisodeSummary;
  intervalMonths: number | null; sellWin20: number | null; sellWin30: number | null;
  reversionDaysMedian: number | null; structuralRatchet60: number | null; structuralRatchet120: number | null;
  qualification: 'insufficient' | 'stop' | 'none' | 'qualified' | 'low_frequency' | 'sell_wrong';
  qualificationLabel: string; action: 'harvest' | 'occupy' | 'observe'; actionLabel: string;
};
export type DecisionModel = {
  funds: Fund[]; market: Market; structuralWindow: number; yearWindow: number;
  dates: string[]; points: DecisionPoint[]; byCode: Record<string, DecisionPoint[]>;
  latest: DecisionPoint[]; latestDate: string | null; latestSource: 'history' | 'quote';
  latestBasis: 'historical_prior_nav' | 'iopv' | 'last_nav';
  latestComparableCount: number;
  marketHistory: MarketPoint[]; marketStats: MarketStats;
  pairBins: PairBinStats[]; pairBinsHighPremium: PairBinStats[];
  switchHistory: SwitchOpportunity[]; purchaseSignals: SignalEvent[];
  discountProfiles: DiscountProfile[]; premiumProfiles: EpisodeProfile[]; miningProfiles: MiningProfile[];
  navPerformance: { startDate: string | null; endDate: string | null; years: number | null; funds: { code: string; growth: number; annualized: number; excessAnnualized: number | null }[] };
  warnings: string[];
};
export type DecisionOptions = { funds?: Fund[]; market?: Market; structuralWindow?: number; yearWindow?: number };
export type VerificationOptions = { from: string; to: string; start: string; end: string; costBps?: number };
export type VerificationPoint = { date: string; a: number; b: number; gross: number; net: number; median: number | null };
export type VerificationMilestone = { horizon: Horizon; date: string | null; a: number | null; b: number | null; gross: number | null; net: number | null; median: number | null };
export type SwitchVerification = { ok: false; error: string } | {
  ok: true; from: string; to: string; requestedStart: string; requestedEnd: string;
  start: string; end: string; adjusted: boolean; adjustment: string | null;
  aReturn: number; bReturn: number; excessGross: number; excessNet: number; costPct: number;
  medianReturn: number | null; versusMedian: number | null; tradingDays: number;
  curve: VerificationPoint[]; milestones: VerificationMilestone[];
  initial: SwitchCandidate; cheapestThen: string | null;
};

// Implementation below. All historical comparisons are descriptive and retain
// the valuation/publication uncertainty of the supplied data.

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive = (value: unknown): value is number => finite(value) && value > 0;
const validDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
};
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
function quantile(values: number[], proportion: number): number | null {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * proportion;
  const low = Math.floor(position), high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}
function percentile(values: number[], current: number): number | null {
  const valid = values.filter(finite);
  return valid.length ? (valid.filter(v => v < current).length + valid.filter(v => v === current).length / 2) / valid.length * 100 : null;
}
export function summarizeDistribution(input: (number | null | undefined)[], negativeWins = false): DistributionStats {
  const values = input.filter(finite);
  return {
    n: values.length, mean: average(values), median: quantile(values, .5),
    winRate: values.length ? values.filter(v => negativeWins ? v < 0 : v > 0).length / values.length * 100 : null,
    q10: quantile(values, .1), q25: quantile(values, .25), q75: quantile(values, .75), q90: quantile(values, .9),
  };
}
const horizonValues = (fn: (h: Horizon) => number | null): HorizonValues => Object.fromEntries(HORIZONS.map(h => [h, fn(h)])) as HorizonValues;
export function pairBinFor(gap: number | null): PairBin | null {
  return finite(gap) ? PAIR_BINS.find(bin => (bin.min === null || gap >= bin.min) && (bin.max === null || gap < bin.max)) ?? null : null;
}
const clampCost = (value: number) => finite(value) ? Math.min(10000, Math.max(0, value)) / 100 : 0.06;

/** C is an independent high-elasticity signal and takes precedence on overlaps. */
export function signalFor(point: Pick<DecisionPoint, 'relative' | 'elastic'>): SignalType | null {
  if (point.elastic !== null && point.elastic >= 2) return 'C';
  if (point.relative === null) return null;
  if (point.relative <= -2) return point.elastic !== null && point.elastic <= -1 ? 'A+' : 'A';
  return point.relative <= -1.75 ? 'A-' : null;
}
function blankPoint(row: Observation, source: 'history' | 'quote' = 'history', turnover: number | null = null): DecisionPoint {
  return { ...row, premium: (row.price / row.nav - 1) * 100, median: null, relative: null,
    structural: null, elastic: null, delta1: null, delta5: null, relativePercentile: null,
    priceChange: null, navGrowth1y: null, navExcess1y: null, navAnnualized: null,
    navExcessAnnual: null, referenceTime: row.navDate ?? null, turnover, source };
}

function enrichPoints(points: DecisionPoint[], dates: string[], window: number, yearWindow: number): void {
  const byDate = new Map<string, DecisionPoint[]>();
  for (const point of points) {
    // This function also enriches clones for a live snapshot. Clear previously
    // derived values so an excluded stale-NAV row cannot retain old signals.
    point.median = null; point.relative = null; point.structural = null; point.elastic = null;
    point.delta1 = null; point.delta5 = null; point.relativePercentile = null;
    point.priceChange = null; point.navGrowth1y = null; point.navExcess1y = null;
    const cohort = byDate.get(point.date) ?? [];
    cohort.push(point); byDate.set(point.date, cohort);
  }
  for (const cohort of byDate.values()) {
    const navGroups = new Map<string, DecisionPoint[]>();
    for (const point of cohort) {
      const key = point.source === 'quote' && point.navDate === undefined ? 'IOPV' : point.navDate!;
      const group = navGroups.get(key) ?? []; group.push(point); navGroups.set(key, group);
    }
    const eligible = [...navGroups].sort((a, b) => b[1].length - a[1].length || b[0].localeCompare(a[0]))[0]?.[1] ?? [];
    if (eligible.length < 2) continue;
    const median = quantile(eligible.map(p => p.premium), .5)!;
    for (const point of eligible) { point.median = median; point.relative = point.premium - median; }
  }
  const index = new Map(dates.map((date, i) => [date, i]));
  const lookup = new Map(points.map(p => [`${p.code}|${p.date}`, p]));
  const windows = new Map<string, number[]>();
  for (const point of points) {
    const i = index.get(point.date)!;
    const previous = i > 0 ? lookup.get(`${point.code}|${dates[i - 1]}`) : undefined;
    const previous5 = i >= 5 ? lookup.get(`${point.code}|${dates[i - 5]}`) : undefined;
    const previousYear = i >= yearWindow ? lookup.get(`${point.code}|${dates[i - yearWindow]}`) : undefined;
    if (previous) point.priceChange = (point.price / previous.price - 1) * 100;
    if (previousYear) point.navGrowth1y = (point.nav / previousYear.nav - 1) * 100;
    if (point.relative === null) continue;
    point.delta1 = previous?.relative == null ? null : point.relative - previous.relative;
    point.delta5 = previous5?.relative == null ? null : point.relative - previous5.relative;
    const values = windows.get(point.code) ?? [];
    values.push(point.relative);
    if (values.length > Math.max(window, yearWindow)) values.shift();
    windows.set(point.code, values);
    point.relativePercentile = percentile(values.slice(-yearWindow), point.relative);
    if (values.length >= window) {
      point.structural = quantile(values.slice(-window), .5);
      point.elastic = point.relative - point.structural!;
    }
  }
  // Relative NAV performance compares identical valuation-date endpoints only.
  for (const [date, cohort] of byDate) {
    const i = index.get(date)!;
    if (i < yearWindow) continue;
    const groups = new Map<string, DecisionPoint[]>();
    for (const point of cohort) {
      const base = lookup.get(`${point.code}|${dates[i - yearWindow]}`);
      if (!base || point.navGrowth1y === null) continue;
      const key = `${base.navDate}|${point.navDate}`;
      const group = groups.get(key) ?? []; group.push(point); groups.set(key, group);
    }
    for (const group of groups.values()) if (group.length >= 2) {
      const baseline = quantile(group.map(p => p.navGrowth1y!), .5)!;
      for (const point of group) point.navExcess1y = point.navGrowth1y! - baseline;
    }
  }
}

type HistoricalAccess = {
  byDate: Map<string, DecisionPoint[]>; lookup: Map<string, DecisionPoint>;
  dateIndex: Map<string, number>;
  forward: (code: string, index: number, horizon: number) => number | null;
  excess: (from: string, to: string, index: number, horizon: number) => number | null;
  peer: (code: string, index: number, horizon: number) => number | null;
};
function historicalAccess(points: DecisionPoint[], dates: string[], funds: Fund[]): HistoricalAccess {
  const byDate = new Map<string, DecisionPoint[]>();
  const lookup = new Map<string, DecisionPoint>();
  const dateIndex = new Map(dates.map((date, i) => [date, i]));
  for (const point of points) {
    lookup.set(`${point.code}|${point.date}`, point);
    const cohort = byDate.get(point.date) ?? []; cohort.push(point); byDate.set(point.date, cohort);
  }
  const cache = new Map<string, number | null>();
  const forward = (code: string, index: number, horizon: number) => {
    if (index < 0 || index + horizon >= dates.length) return null;
    const key = `${code}|${index}|${horizon}`;
    if (cache.has(key)) return cache.get(key)!;
    const start = lookup.get(`${code}|${dates[index]}`), end = lookup.get(`${code}|${dates[index + horizon]}`);
    const result = start && end ? (end.price / start.price - 1) * 100 : null;
    cache.set(key, result); return result;
  };
  const excess = (from: string, to: string, index: number, horizon: number) => {
    const a = forward(from, index, horizon), b = forward(to, index, horizon);
    return a === null || b === null ? null : b - a;
  };
  const peer = (code: string, index: number, horizon: number) => {
    const own = forward(code, index, horizon);
    if (own === null) return null;
    const peers = funds.filter(f => f.code !== code).map(f => forward(f.code, index, horizon)).filter(finite);
    return peers.length ? own - average(peers)! : null;
  };
  return { byDate, lookup, dateIndex, forward, excess, peer };
}

function collectPairStats(access: HistoricalAccess, dates: string[]) {
  type Samples = Record<Horizon, number[]>;
  const blank = () => Object.fromEntries(HORIZONS.map(h => [h, [] as number[]])) as Samples;
  const all = PAIR_BINS.map(blank), high = PAIR_BINS.map(blank);
  for (let index = 0; index < dates.length; index++) {
    const cohort = access.byDate.get(dates[index]) ?? [];
    for (const from of cohort) for (const to of cohort) {
      if (from.code === to.code || from.relative === null || to.relative === null || from.relative <= to.relative || from.elastic === null || to.elastic === null) continue;
      const bin = pairBinFor(from.elastic - to.elastic)!;
      const b = PAIR_BINS.indexOf(bin);
      for (const horizon of HORIZONS) {
        const value = access.excess(from.code, to.code, index, horizon);
        if (value === null) continue;
        all[b][horizon].push(value);
        if (from.median !== null && from.median >= 8) high[b][horizon].push(value);
      }
    }
  }
  const summarize = (bins: Samples[]): PairBinStats[] => bins.map((sample, i) => ({ bin: PAIR_BINS[i], horizons: Object.fromEntries(HORIZONS.map(h => [h, summarizeDistribution(sample[h])])) as HorizonStats }));
  return { pairBins: summarize(all), pairBinsHighPremium: summarize(high) };
}

function collectSwitchHistory(access: HistoricalAccess, dates: string[], yearWindow: number): SwitchOpportunity[] {
  const opportunities: SwitchOpportunity[] = [];
  for (let index = Math.max(0, dates.length - yearWindow); index < dates.length; index++) {
    const cohort = (access.byDate.get(dates[index]) ?? []).filter(p => p.relative !== null && p.elastic !== null && p.structural !== null);
    const to = [...cohort].sort((a, b) => a.relative! - b.relative! || a.code.localeCompare(b.code))[0];
    if (!to) continue;
    const from = cohort.filter(p => p.relative! > to.relative!).sort((a, b) => (b.elastic! - to.elastic!) - (a.elastic! - to.elastic!) || a.code.localeCompare(b.code))[0];
    if (!from || from.elastic! - to.elastic! < 3.16) continue;
    const elasticGap = from.elastic! - to.elastic!;
    opportunities.push({ date: dates[index], from: from.code, to: to.code,
      rawGap: from.relative! - to.relative!, structuralGap: from.structural! - to.structural!, elasticGap,
      bin: pairBinFor(elasticGap)!, forward30: access.excess(from.code, to.code, index, 30),
      forward60: access.excess(from.code, to.code, index, 60), remaining30: Math.max(0, 30 - (dates.length - 1 - index)),
    });
  }
  return opportunities.reverse();
}

function collectSignalEvents(byCode: Record<string, DecisionPoint[]>, access: HistoricalAccess, dates: string[], yearWindow: number, latest: DecisionPoint[]): SignalEvent[] {
  const events: SignalEvent[] = [];
  const cutoff = Math.max(0, dates.length - yearWindow);
  const latestByCode = new Map(latest.map(p => [p.code, p]));
  for (const [code, series] of Object.entries(byCode)) {
    let previous: SignalEvent | null = null;
    for (const point of series) {
      const index = access.dateIndex.get(point.date)!;
      const type = signalFor(point);
      if (type) {
        if (previous && index - previous.lastIndex <= 5) {
          previous.lastIndex = index; previous.lastDate = point.date; previous.occurrences++;
        } else {
          const event: SignalEvent = {
            id: `${code}-${type}-${point.date}`, code, type, startDate: point.date, lastDate: point.date,
            startIndex: index, lastIndex: index, occurrences: 1, active: false,
            relative: point.relative!, elastic: point.elastic,
            peerExcess: horizonValues(h => access.peer(code, index, h)),
          };
          events.push(event); previous = event;
        }
      }
    }
    if (previous) {
      const current = latestByCode.get(code);
      // An episode remains current only if the actual latest signal still holds.
      previous.active = !!current && signalFor(current) !== null && dates.length - 1 - previous.lastIndex <= 5;
    }
  }
  return events.filter(event => event.startIndex >= cutoff).sort((a, b) => b.startDate.localeCompare(a.startDate) || a.code.localeCompare(b.code));
}

function collectEpisodes(code: string, series: DecisionPoint[], kind: 'discount' | 'premium', access: HistoricalAccess, dates: string[]): Episode[] {
  const episodes: Episode[] = [];
  let current: Episode | null = null;
  let hasPriorValid = false;
  for (const point of series) {
    const value = kind === 'discount' ? point.relative : point.elastic;
    if (value === null) continue;
    const index = access.dateIndex.get(point.date)!;
    const enters = kind === 'discount' ? value <= -1.75 : value >= 2;
    const leaves = kind === 'discount' ? value > -1.25 : value <= 1;
    if (!current && enters) {
      current = {
        code, kind, startDate: point.date, endDate: null, startIndex: index, endIndex: null,
        leftCensored: !hasPriorValid, initialRelative: point.relative, initialElastic: point.elastic,
        recovery: horizonValues(h => {
          const future = index + h < dates.length ? access.lookup.get(`${code}|${dates[index + h]}`) : undefined;
          const futureValue = future?.relative;
          return futureValue == null || point.relative === null ? null : kind === 'discount' ? futureValue - point.relative : point.relative - futureValue;
        }),
        peerExcess: horizonValues(h => access.peer(code, index, h)), reversionDays: null,
        structuralRatchet60: null,
      };
      const before60 = index >= 60 ? access.lookup.get(`${code}|${dates[index - 60]}`) : undefined;
      if (point.structural !== null && before60?.structural != null) current.structuralRatchet60 = point.structural - before60.structural;
      if (kind === 'premium') {
        for (let j = index + 1; j < dates.length; j++) {
          const future = access.lookup.get(`${code}|${dates[j]}`);
          if (future?.elastic != null && future.elastic <= .5) { current.reversionDays = j - index; break; }
        }
      }
      episodes.push(current);
    } else if (current && leaves) {
      current.endDate = point.date; current.endIndex = index; current = null;
    }
    hasPriorValid = true;
  }
  return episodes;
}

function summarizeEpisodes(episodes: Episode[]): EpisodeSummary {
  const valid = episodes.filter(e => !e.leftCensored);
  return {
    total: valid.length, completed: valid.filter(e => e.endDate !== null).length,
    leftCensored: episodes.filter(e => e.leftCensored).length,
    recovery20: summarizeDistribution(valid.map(e => e.recovery[20])), recovery30: summarizeDistribution(valid.map(e => e.recovery[30])),
    peer20: summarizeDistribution(valid.map(e => e.peerExcess[20])), peer30: summarizeDistribution(valid.map(e => e.peerExcess[30])), peer60: summarizeDistribution(valid.map(e => e.peerExcess[60])),
  };
}
function makeEpisodeProfile(code: string, episodes: Episode[], cutoff: number): EpisodeProfile {
  return { code, episodes, all: summarizeEpisodes(episodes), recent: summarizeEpisodes(episodes.filter(e => e.startIndex >= cutoff)), older: summarizeEpisodes(episodes.filter(e => e.startIndex < cutoff)) };
}
function discountProfile(base: EpisodeProfile): DiscountProfile {
  const stats = base.all.recovery20;
  const slow = stats.n ? stats.mean! < .75 || stats.winRate! < 75 : null;
  const label = base.all.total === 0 ? '无折价事件' : slow === null ? '观察未成熟' : slow ? base.all.total >= 3 ? '长期折价倾向' : '疑似缓慢回归' : '偶发折价';
  return { ...base, slow, label, suppressPurchase: slow === true };
}
function miningProfile(base: EpisodeProfile, points: DecisionPoint[], latest: DecisionPoint | undefined, access: HistoricalAccess, dates: string[]): MiningProfile {
  const valid = base.episodes.filter(e => !e.leftCensored);
  const intervals = valid.slice(1).map((event, i) => (event.startIndex - valid[i].startIndex) / 21);
  const sell20 = summarizeDistribution(valid.map(e => e.peerExcess[20]), true);
  const sell30 = summarizeDistribution(valid.map(e => e.peerExcess[30]), true);
  const ratchet60 = quantile(valid.map(e => e.structuralRatchet60).filter(finite), .5);
  let ratchet120: number | null = null;
  if (latest?.structural != null) {
    const dateIndex = access.dateIndex.get(latest.date);
    const currentIndex = dateIndex ?? dates.length;
    const prior = currentIndex >= 120 ? access.lookup.get(`${base.code}|${dates[currentIndex - 120]}`) : undefined;
    if (prior?.structural != null) ratchet120 = latest.structural - prior.structural;
  }
  let qualification: MiningProfile['qualification'];
  let qualificationLabel: string;
  if (points.length < 150) { qualification = 'insufficient'; qualificationLabel = '历史不足 150 点'; }
  else if ((ratchet60 !== null && ratchet60 >= 1.5) || (ratchet120 !== null && ratchet120 >= 1.5)) { qualification = 'stop'; qualificationLabel = '结构抬升，暂停模型'; }
  else if (!valid.length) { qualification = 'none'; qualificationLabel = '无完整起点的溢价事件'; }
  else if (valid.length >= 5 && sell20.n >= 5 && sell20.winRate! >= 75 && ratchet60 !== null && ratchet120 !== null) { qualification = 'qualified'; qualificationLabel = '通过历史条件筛选'; }
  else if (sell20.n && sell20.winRate! < 75) { qualification = 'sell_wrong'; qualificationLabel = '卖出后跑输比例不足'; }
  else { qualification = 'low_frequency'; qualificationLabel = '事件或成熟样本偏少'; }
  let action: MiningProfile['action'] = 'observe', actionLabel = '继续观察';
  if (qualification === 'qualified' && latest?.elastic != null) {
    if (latest.elastic >= 2) { action = 'harvest'; actionLabel = '进入收割观察区'; }
    else if (latest.elastic <= .5 && latest.relative !== null && latest.relative <= .5) { action = 'occupy'; actionLabel = '进入占位观察区'; }
  }
  return {
    code: base.code, pointCount: points.length, episodes: base.episodes, summary: base.all,
    intervalMonths: quantile(intervals, .5), sellWin20: sell20.winRate, sellWin30: sell30.winRate,
    reversionDaysMedian: quantile(valid.map(e => e.reversionDays).filter(finite), .5),
    structuralRatchet60: ratchet60, structuralRatchet120: ratchet120, qualification, qualificationLabel, action, actionLabel,
  };
}

function navPerformance(byCode: Record<string, DecisionPoint[]>): DecisionModel['navPerformance'] {
  const maps = Object.entries(byCode).map(([code, rows]) => ({ code, values: new Map(rows.filter(p => p.navDate && validDate(p.navDate)).map(p => [p.navDate!, p.nav])) })).filter(row => row.values.size >= 2);
  if (maps.length < 2) return { startDate: null, endDate: null, years: null, funds: [] };
  const common = [...maps[0].values.keys()].filter(date => maps.every(row => row.values.has(date))).sort();
  if (common.length < 2) return { startDate: null, endDate: null, years: null, funds: [] };
  const endDate = common[common.length - 1];
  const threeYears = new Date(`${endDate}T00:00:00Z`); threeYears.setUTCFullYear(threeYears.getUTCFullYear() - 3);
  const targetStart = threeYears.toISOString().slice(0, 10);
  const startDate = common.find(date => date >= targetStart)!;
  const years = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 / 365.25;
  if (!(years > 0)) return { startDate, endDate, years: null, funds: [] };
  const returns = maps.map(row => {
    const ratio = row.values.get(endDate)! / row.values.get(startDate)!;
    return { code: row.code, growth: (ratio - 1) * 100, annualized: (ratio ** (1 / years) - 1) * 100, excessAnnualized: null as number | null };
  }).filter(row => finite(row.growth) && finite(row.annualized));
  const baseline = quantile(returns.map(row => row.annualized), .5);
  for (const row of returns) row.excessAnnualized = baseline === null ? null : row.annualized - baseline;
  return { startDate, endDate, years, funds: returns };
}

/**
 * Previous-valuation-NAV decision basis. NAV dates must be strictly before price
 * dates. That is a conservative comparison convention, not evidence of the
 * actual publication time or a claim that historical trades were executable.
 */
export function buildDecisionModel(rows: Observation[], quotes: DecisionQuote[] = [], options: DecisionOptions = {}): DecisionModel {
  const market = options.market ?? 'nasdaq';
  const funds = (options.funds ?? FUNDS).filter(f => f.market === market);
  const known = new Set(funds.map(f => f.code));
  const structuralWindow = Math.max(2, Math.min(1000, Math.round(options.structuralWindow ?? 100)));
  const yearWindow = Math.max(5, Math.min(2000, Math.round(options.yearWindow ?? 250)));
  const seen = new Set<string>();
  const points: DecisionPoint[] = [];
  let rejected = 0;
  for (const row of rows) {
    if (!known.has(row.code)) continue;
    const key = `${row.code}|${row.date}`;
    if (!validDate(row.date) || !validDate(row.navDate) || row.navDate >= row.date || !positive(row.price) || !positive(row.nav) || seen.has(key)) { rejected++; continue; }
    seen.add(key);
    const turnover = (row as Observation & { turnover?: number }).turnover;
    points.push(blankPoint(row, 'history', finite(turnover) && turnover >= 0 ? turnover : null));
  }
  points.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  const dates = [...new Set(points.map(p => p.date))].sort();
  enrichPoints(points, dates, structuralWindow, yearWindow);
  const byCode = Object.fromEntries(funds.map(f => [f.code, points.filter(p => p.code === f.code)]));
  const access = historicalAccess(points, dates, funds);
  const marketHistory: MarketPoint[] = dates.flatMap(date => {
    const cohort = (access.byDate.get(date) ?? []).filter(p => p.relative !== null);
    return cohort.length >= 2 && cohort[0].median !== null ? [{ date, median: cohort[0].median, count: cohort.length }] : [];
  });
  const lastHistoricalDate = marketHistory[marketHistory.length - 1]?.date ?? null;
  let latest = lastHistoricalDate ? (access.byDate.get(lastHistoricalDate) ?? []).map(p => ({ ...p })) : [];
  let latestDate = lastHistoricalDate;
  let latestSource: DecisionModel['latestSource'] = 'history';
  let latestBasis: DecisionModel['latestBasis'] = 'historical_prior_nav';
  const historicalComparableCount = latest.filter(p => p.relative !== null).length;
  const quoteGroups = new Map<string, DecisionQuote[]>();
  const quoteSeen = new Set<string>();
  for (const quote of quotes) {
    if (!known.has(quote.code) || !positive(quote.price) || !quote.quoteTime) continue;
    const date = /^\d{14}$/.test(quote.quoteTime) ? `${quote.quoteTime.slice(0, 4)}-${quote.quoteTime.slice(4, 6)}-${quote.quoteTime.slice(6, 8)}` : quote.quoteTime.slice(0, 10);
    if (!validDate(date) || (lastHistoricalDate && date < lastHistoricalDate) || quoteSeen.has(`${quote.code}|${date}`)) continue;
    const group = quoteGroups.get(date) ?? []; group.push(quote); quoteGroups.set(date, group); quoteSeen.add(`${quote.code}|${date}`);
  }
  let newestQuoteDate: string | undefined;
  let selectedQuotes: DecisionQuote[] = [];
  let skippedIncompleteQuotes = false;
  for (const date of [...quoteGroups.keys()].sort().reverse()) {
    const group = quoteGroups.get(date)!;
    if (group.length < 2) continue;
    if (group.every(quote => positive(quote.iopv))) {
      if (group.length < historicalComparableCount) { skippedIncompleteQuotes = true; continue; }
      newestQuoteDate = date; selectedQuotes = group; latestBasis = 'iopv'; break;
    }
    const navGroups = new Map<string, DecisionQuote[]>();
    for (const quote of group) {
      if (!positive(quote.nav) || !validDate(quote.navDate) || quote.navDate >= date) continue;
      const navGroup = navGroups.get(quote.navDate) ?? []; navGroup.push(quote); navGroups.set(quote.navDate, navGroup);
    }
    const navDate = [...navGroups.keys()].filter(day => navGroups.get(day)!.length >= 2).sort().at(-1);
    if (navDate) {
      const navGroup = navGroups.get(navDate)!;
      if (navGroup.length < historicalComparableCount) { skippedIncompleteQuotes = true; continue; }
      newestQuoteDate = date; selectedQuotes = navGroup; latestBasis = 'last_nav'; break;
    }
  }
  if (newestQuoteDate) {
    const quotePoints = selectedQuotes.map(quote => {
      const point = blankPoint({ code: quote.code, date: newestQuoteDate!, price: quote.price!, nav: latestBasis === 'iopv' ? quote.iopv! : quote.nav!, navDate: latestBasis === 'iopv' ? undefined : quote.navDate! }, 'quote', finite(quote.turnover) && quote.turnover >= 0 ? quote.turnover : null);
      point.referenceTime = latestBasis === 'iopv' ? quote.iopvTime ?? null : quote.navDate;
      return point;
    });
    const enriched = points.filter(p => p.date < newestQuoteDate).map(p => ({ ...p }));
    enriched.push(...quotePoints);
    const liveDates = [...new Set(enriched.map(p => p.date))].sort();
    enrichPoints(enriched, liveDates, structuralWindow, yearWindow);
    for (const point of quotePoints) {
      const quote = selectedQuotes.find(q => q.code === point.code)!;
      if (finite(quote.changePct)) point.priceChange = quote.changePct;
      else if (positive(quote.previousClose)) point.priceChange = (point.price / quote.previousClose - 1) * 100;
      if (latestBasis === 'iopv') {
        point.navGrowth1y = null; point.navExcess1y = null;
        // Historical observations use prior-date disclosed NAV, not archived
        // IOPV. Do not present changes or ranks across these unlike bases as
        // same-basis daily changes or a historical IOPV percentile.
        point.delta1 = null; point.delta5 = null; point.relativePercentile = null;
      }
    }
    latest = quotePoints; latestDate = newestQuoteDate; latestSource = 'quote';
  }
  const currentTurnover = new Map(quotes.filter(q => known.has(q.code) && finite(q.turnover) && q.turnover! >= 0).map(q => [q.code, q.turnover!]));
  // Current turnover is never copied into historical points or called daily mean.
  if (latestSource === 'history') for (const point of latest) {
    const quote = quotes.find(q => q.code === point.code && q.quoteTime?.slice(0, 10) === point.date);
    if (quote && currentTurnover.has(point.code)) point.turnover = currentTurnover.get(point.code)!;
  }
  const nav = navPerformance(byCode);
  for (const point of latest) {
    const performance = nav.funds.find(f => f.code === point.code);
    if (performance) { point.navAnnualized = performance.annualized; point.navExcessAnnual = performance.excessAnnualized; }
  }
  const mean = average(marketHistory.map(p => p.median));
  const latestComparableCount = latest.filter(p => p.relative !== null).length;
  const currentMedian = latest.find(p => p.median !== null)?.median ?? null;
  const historicalLatest = marketHistory.at(-1)?.median ?? null;
  const marketStats: MarketStats = {
    latest: currentMedian, historicalLatest, percentileValue: historicalLatest, mean,
    percentile: historicalLatest === null ? null : percentile(marketHistory.map(p => p.median), historicalLatest),
    collapse: historicalLatest !== null && mean !== null && historicalLatest > -100 ? ((1 + mean / 100) / (1 + historicalLatest / 100) - 1) * 100 : null,
    sampleCount: marketHistory.length, startDate: marketHistory[0]?.date ?? null, endDate: marketHistory.at(-1)?.date ?? null,
  };
  const cutoff = Math.max(0, dates.length - yearWindow);
  const discountProfiles = funds.map(f => discountProfile(makeEpisodeProfile(f.code, collectEpisodes(f.code, byCode[f.code], 'discount', access, dates), cutoff)));
  const premiumProfiles = funds.map(f => makeEpisodeProfile(f.code, collectEpisodes(f.code, byCode[f.code], 'premium', access, dates), cutoff));
  return {
    funds, market, structuralWindow, yearWindow, dates, points, byCode, latest, latestDate, latestSource, latestBasis, latestComparableCount,
    marketHistory, marketStats, ...collectPairStats(access, dates),
    switchHistory: collectSwitchHistory(access, dates, yearWindow),
    purchaseSignals: collectSignalEvents(byCode, access, dates, yearWindow, latest),
    discountProfiles, premiumProfiles,
    miningProfiles: premiumProfiles.map(profile => miningProfile(profile, byCode[profile.code], latest.find(p => p.code === profile.code), access, dates)),
    navPerformance: nav,
    warnings: [
      '历史统计为事后价格比较；前一净值日期不等于当时已知，数据未包含实际净值公告时刻。',
      '同一天的多组基金对、连续日期信号和观察窗口相互重叠，样本并不独立；胜率不代表未来概率。',
      '折价与挖矿分类是固定阈值的历史筛选结果，不是对基金内在价值或未来收益的认定。',
      '净值表现为单位净值变化，未加入现金分红，不等于分红再投资总回报。',
      '历史横截面只比较相同净值日期的主样本组；净值滞后的离群基金保留原始溢价，但不参与偏离与信号计算。',
      ...(latestBasis === 'iopv' ? ['当前横截面统一使用 IOPV，历史统计使用前一净值日期口径；二者来源时点不同。IOPV 独立时间未提供时不能认定为实时公允值。'] : []),
      ...(skippedIncompleteQuotes ? ['在线报价的同口径基金不完整，当前决策保留较完整的历史同日横截面；请核对标注日期。'] : []),
      ...(latestComparableCount < funds.length ? [`当前可比基金为 ${latestComparableCount}/${funds.length}，不输出推荐或可考虑换仓状态。`] : []),
      ...(rejected ? [`已剔除 ${rejected} 条日期、净值配对、数值或重复记录不合要求的数据。`] : []),
    ],
  };
}

function candidate(model: DecisionModel, from: DecisionPoint, to: DecisionPoint, costBps: number, excluded = false): SwitchCandidate {
  const rawGap = from.relative !== null && to.relative !== null ? from.relative - to.relative : null;
  const structuralGap = from.structural !== null && to.structural !== null ? from.structural - to.structural : null;
  const elasticGap = from.elastic !== null && to.elastic !== null ? from.elastic - to.elastic : null;
  const sellContribution = from.elastic, buyContribution = to.elastic === null ? null : -to.elastic;
  let domination = '分解样本不足';
  if (sellContribution !== null && buyContribution !== null && elasticGap !== null) {
    if (elasticGap <= 0) domination = '暂无正向弹性价差';
    else if (sellContribution / elasticGap >= 2 / 3) domination = '卖出端偏贵主导';
    else if (buyContribution / elasticGap >= 2 / 3) domination = '买入端偏便宜主导';
    else domination = '双侧共同贡献';
  }
  const bin = pairBinFor(elasticGap);
  const useHighRegime = from.median !== null && from.median >= 8;
  const stats30 = (useHighRegime ? model.pairBinsHighPremium : model.pairBins).find(b => b.bin.key === bin?.key)?.horizons[30] ?? summarizeDistribution([]);
  const costPct = clampCost(costBps);
  const expected30Net = stats30.mean === null ? null : stats30.mean - costPct;
  let status: SwitchCandidate['status'] = 'observe', reason = '暂未达到模型观察阈值';
  if (excluded) reason = '已从买入候选中排除';
  else if (from.date === model.latestDate && model.latestComparableCount < model.funds.length) { status = 'insufficient'; reason = `当期可比基金不完整 ${model.latestComparableCount}/${model.funds.length}`; }
  else if (rawGap === null || structuralGap === null || elasticGap === null) { status = 'insufficient'; reason = '有效同日或结构窗口不足'; }
  else if (stats30.n < 3) { status = 'insufficient'; reason = '该分档成熟 30 日样本少于 3 个'; }
  else if (rawGap <= 0) reason = '目标相对溢价没有更低';
  else if (elasticGap >= 3.16 && stats30.winRate! >= 80 && expected30Net! >= .5) { status = 'recommended'; reason = '达到弹性价差、样本胜率与扣费均值阈值'; }
  else if (elasticGap >= 2.09 && expected30Net! >= .5) { status = 'possible'; reason = '达到可观察价差与扣费均值阈值'; }
  return { from: from.code, to: to.code, date: from.date, rawGap, structuralGap, elasticGap, sellContribution, buyContribution, domination, bin, stats30, expected30Net, costPct, status, reason, excluded };
}

export function getSwitchDecision(model: DecisionModel, holdCode: string, excludedCodes: string[] = [], costBps = 6): SwitchDecision {
  const holding = model.latest.find(p => p.code === holdCode) ?? null;
  if (!holding) return { holding: null, target: null, targets: [], reason: '所选持仓在最新同日样本中暂无有效数据' };
  const targets = model.latest.filter(p => p.code !== holdCode && p.date === holding.date).sort((a, b) => (a.relative ?? Infinity) - (b.relative ?? Infinity) || a.code.localeCompare(b.code)).map(p => candidate(model, holding, p, costBps, excludedCodes.includes(p.code)));
  const target = targets.find(p => !p.excluded) ?? null;
  return { holding, target, targets, reason: target ? target.reason : '所有可比目标均被排除或暂无有效数据' };
}

export function verifySwitch(model: DecisionModel, options: VerificationOptions): SwitchVerification {
  const { from, to, start, end } = options;
  if (from === to) return { ok: false, error: '请选择两只不同的基金。' };
  if (!validDate(start) || !validDate(end) || start >= end) return { ok: false, error: '开始日期必须早于结束日期，格式为 YYYY-MM-DD。' };
  if (!model.funds.some(f => f.code === from) || !model.funds.some(f => f.code === to)) return { ok: false, error: '所选基金不属于当前指数样本。' };
  if (!model.dates.length || end > model.dates[model.dates.length - 1]) return { ok: false, error: '结束日期超出已获取的历史数据，不能用未来日期计算结果。' };
  const access = historicalAccess(model.points, model.dates, model.funds);
  const common = model.dates.filter(date => date >= start && date <= end && access.lookup.has(`${from}|${date}`) && access.lookup.has(`${to}|${date}`));
  if (common.length < 2) return { ok: false, error: '所选区间不足两个共同有效交易日期。' };
  const actualStart = common[0], actualEnd = common[common.length - 1];
  const a0 = access.lookup.get(`${from}|${actualStart}`)!, b0 = access.lookup.get(`${to}|${actualStart}`)!;
  const costPct = clampCost(options.costBps ?? 6);
  const curve: VerificationPoint[] = common.map(date => {
    const a = (access.lookup.get(`${from}|${date}`)!.price / a0.price - 1) * 100;
    const b = (access.lookup.get(`${to}|${date}`)!.price / b0.price - 1) * 100;
    const returns = model.funds.map(f => {
      const initial = access.lookup.get(`${f.code}|${actualStart}`), terminal = access.lookup.get(`${f.code}|${date}`);
      return initial && terminal ? (terminal.price / initial.price - 1) * 100 : null;
    }).filter(finite);
    return { date, a, b, gross: b - a, net: b - a - costPct, median: returns.length >= 2 ? quantile(returns, .5) : null };
  });
  const startIndex = access.dateIndex.get(actualStart)!;
  const endIndex = access.dateIndex.get(actualEnd)!;
  const milestones: VerificationMilestone[] = HORIZONS.map(horizon => {
    const date = model.dates[startIndex + horizon];
    const point = date && date <= actualEnd ? curve.find(p => p.date === date) : undefined;
    return { horizon, date: point?.date ?? null, a: point?.a ?? null, b: point?.b ?? null, gross: point?.gross ?? null, net: point?.net ?? null, median: point?.median ?? null };
  });
  const final = curve[curve.length - 1];
  const initial = candidate(model, a0, b0, options.costBps ?? 6);
  const cheapest = [...(access.byDate.get(actualStart) ?? [])].filter(p => p.relative !== null).sort((a, b) => a.relative! - b.relative! || a.code.localeCompare(b.code))[0];
  const adjusted = actualStart !== start || actualEnd !== end;
  return { ok: true, from, to, requestedStart: start, requestedEnd: end, start: actualStart, end: actualEnd,
    adjusted, adjustment: adjusted ? `使用区间内首末共同有效交易日 ${actualStart} 至 ${actualEnd}。` : null,
    aReturn: final.a, bReturn: final.b, excessGross: final.gross, excessNet: final.net,
    costPct, medianReturn: final.median, versusMedian: final.median === null ? null : final.b - final.median,
    tradingDays: endIndex - startIndex, curve, milestones, initial, cheapestThen: cheapest?.code ?? null,
  };
}
