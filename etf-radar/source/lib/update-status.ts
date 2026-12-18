export const DATA_UPDATED_EVENT = 'etf-radar:data-updated';

export type DatasetUpdate = {
  label: string;
  outcome: 'ok' | 'partial' | 'failed';
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  latestObservationAt: string | null;
  sourceDates: Record<string, string>;
  errors: string[];
};

export type UpdateStatus = {
  schemaVersion: 1;
  mode: 'scheduled-snapshot';
  expectedQuoteIntervalMinutes: number;
  lastAttemptAt: string;
  lastFinishedAt: string;
  lastSuccessAt: string | null;
  lastDailyAttemptAt: string | null;
  lastDailySuccessAt: string | null;
  runUrl: string | null;
  datasets: Record<string, DatasetUpdate>;
};

export function validUpdateStatus(value: unknown): value is UpdateStatus {
  if (!value || typeof value !== 'object') return false;
  const record = value as UpdateStatus;
  return record.schemaVersion === 1 && record.mode === 'scheduled-snapshot'
    && typeof record.lastFinishedAt === 'string' && Number.isFinite(Date.parse(record.lastFinishedAt))
    && Number.isFinite(record.expectedQuoteIntervalMinutes) && record.expectedQuoteIntervalMinutes > 0
    && !!record.datasets && typeof record.datasets === 'object' && !Array.isArray(record.datasets)
    && Object.values(record.datasets).every(item => item && ['ok', 'partial', 'failed'].includes(item.outcome)
      && typeof item.label === 'string' && Array.isArray(item.errors)
      && !!item.sourceDates && typeof item.sourceDates === 'object'
      && Object.values(item.sourceDates).every(date => typeof date === 'string'));
}

/** Collector health is separate from the dates published by each upstream source. */
export function collectorState(record: UpdateStatus, now = Date.now()) {
  const age = now - Date.parse(record.lastFinishedAt);
  const maxAge = Math.max(60, record.expectedQuoteIntervalMinutes * 3) * 60_000;
  if (!Number.isFinite(age) || age < -5 * 60_000) return 'unknown';
  if (age > maxAge) return 'delayed';
  const outcomes = Object.values(record.datasets).map(item => item.outcome);
  if (!outcomes.length || outcomes.every(item => item === 'failed')) return 'failed';
  if (outcomes.some(item => item !== 'ok')) return 'partial';
  return 'collected';
}

export function statusTime(value: string | null | undefined) {
  if (!value) return '尚无记录';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (/^\d{14}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)} ${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}`;
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : value;
}

export function sourceDateLabel(key: string) {
  const labels: Record<string, string> = { quote: '报价', nav: '净值', history: '日线', trailing: '长期滚动 PE', dailyTrailing: '日度滚动 PE', forward: '远期 PE' };
  return key.split(':').map(part => labels[part] ?? part).join(' · ');
}
