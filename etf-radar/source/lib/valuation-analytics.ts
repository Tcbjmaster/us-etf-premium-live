import type { PeObservation, PeTrack } from './valuation-types';

export const VALUATION_WINDOWS = [1, 3, 5, 10, 30] as const;
export type ValuationYears = typeof VALUATION_WINDOWS[number];
export type ValuationWindow = {
  years: number;
  first: string | null;
  last: string | null;
  count: number;
  status: 'ready' | 'snapshots' | 'insufficient';
  median: number | null;
  percentile: number | null;
  higherPct: number | null;
  lowerPct: number | null;
  samePct: number | null;
};

function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** Quote timestamps belong to the New York trading date. Date-only closes already carry that date. */
export function valuationQuoteDay(asOf: string) {
  if (validDate(asOf)) return asOf;
  if (!/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(asOf)) return null;
  const time = Date.parse(asOf);
  return Number.isFinite(time) ? new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(time) : null;
}

/** A month owns one vote even when observations arrive several times per day. */
export function monthlyObservations(rows: PeObservation[], asOf = '9999-12-31'): PeObservation[] {
  const months = new Map<string, PeObservation>();
  for (const row of rows) {
    if (!validDate(row.date) || !Number.isFinite(row.value) || row.value <= 0 || row.date > asOf) continue;
    const month = row.date.slice(0, 7);
    const existing = months.get(month);
    if (!existing || row.date >= existing.date) months.set(month, row);
  }
  return Array.from(months.values()).sort((left, right) => left.date.localeCompare(right.date));
}

export function monthNumber(date: string) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

export function priorValuationWindow(
  rows: PeObservation[], target: PeObservation | undefined, years: ValuationYears,
  comparison: PeTrack['comparison'], cadenceMonths = 1,
): ValuationWindow {
  const targetMonth = target ? monthNumber(target.date) : 0;
  const windowMonths = years * 12;
  const preceding = target ? rows.filter(row => {
    const distance = targetMonth - monthNumber(row.date);
    return distance > 0 && distance <= windowMonths;
  }) : [];
  const count = preceding.length;
  const first = preceding[0]?.date ?? null;
  const last = preceding.at(-1)?.date ?? null;
  const summary: ValuationWindow = {
    years, count, first, last, status: comparison === 'snapshots' ? 'snapshots' : 'insufficient',
    median: null, percentile: null, higherPct: null, lowerPct: null, samePct: null,
  };
  // A selected collection of snapshots has no representative time distribution.
  if (!target || !first || comparison === 'snapshots') return summary;
  const monthsCovered = targetMonth - monthNumber(first);
  const expectedSamples = Math.ceil(monthsCovered / cadenceMonths);
  const minSamples = Math.ceil(12 / cadenceMonths);
  if (count < minSamples || count / expectedSamples < .75) return summary;

  const values = preceding.map(row => row.value).sort((left, right) => left - right);
  const midpoint = Math.floor(count / 2);
  const median = count % 2 ? values[midpoint] : (values[midpoint - 1] + values[midpoint]) / 2;
  const lower = values.filter(value => value < target.value).length;
  const equal = values.filter(value => value === target.value).length;
  return {
    ...summary, status: 'ready', median,
    percentile: 100 * (lower + equal / 2) / count,
    higherPct: 100 * (count - lower - equal) / count,
    lowerPct: 100 * lower / count, samePct: 100 * equal / count,
  };
}

/** Last calendar date of the chosen month, bounded by the latest available date. */
export function monthCutoff(month: string, latest: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return latest;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return end < latest ? end : latest;
}
