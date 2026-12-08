import type { IndexValuation, PeTrack, ValuationSymbol } from './valuation-types';

const hour = 60 * 60 * 1000;
const cache = new Map<ValuationSymbol, { expires: number; value: IndexValuation }>();

export function combineTrack(archive: PeTrack, incoming: PeTrack): PeTrack {
  if (!incoming.history.length) return archive;
  if (archive.id !== incoming.id) return incoming;
  const observations = new Map(archive.history.map(point => [point.date, point]));
  for (const point of incoming.history) {
    if (Number.isFinite(point.value) && point.value > 0) observations.set(point.date, point);
  }
  const history = Array.from(observations.values()).sort((a, b) => a.date.localeCompare(b.date));
  let reference = incoming.reference ?? archive.reference;
  if (archive.reference && reference && archive.reference.date > reference.date) reference = archive.reference;
  return { ...incoming, history, reference };
}

/** Keep original observation dates on refresh, including partial source failures. */
export async function readValuation(
  symbol: ValuationSymbol,
  archive: IndexValuation,
  refresh: () => Promise<IndexValuation>,
): Promise<IndexValuation> {
  const previous = cache.get(symbol);
  if (previous && previous.expires > Date.now()) return previous.value;
  const retained = previous?.value ?? archive;
  let value: IndexValuation;
  try {
    const update = await refresh();
    if (update.symbol !== symbol || !Array.isArray(update.trailing?.history) || !Array.isArray(update.forward?.history)) {
      throw new Error('Invalid index valuation response');
    }
    const daily = update.dailyTrailing;
    value = {
      ...update,
      trailing: combineTrack(retained.trailing, update.trailing),
      forward: combineTrack(retained.forward, update.forward),
      dailyTrailing: daily?.history?.length
        ? (retained.dailyTrailing ? combineTrack(retained.dailyTrailing, daily) : daily)
        : retained.dailyTrailing,
    };
  } catch {
    value = { ...retained, stale: true, warnings: [...new Set([...retained.warnings, '本轮更新未取得有效估值。页面继续显示上次观测及原日期。'])] };
  }
  cache.set(symbol, { expires: Date.now() + (value.stale ? 5 * 60 * 1000 : hour), value });
  return value;
}
