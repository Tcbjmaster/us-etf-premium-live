import type { ValuationSymbol } from './valuation-types';
import type { ValuationSummary } from './valuation-summary';

const cache = new Map<ValuationSymbol, { value: ValuationSummary; expires: number }>();

export async function readValuationSummary(archive: ValuationSummary, refresh: () => Promise<ValuationSummary>): Promise<ValuationSummary> {
  const previous = cache.get(archive.symbol);
  if (previous && previous.expires > Date.now()) return previous.value;
  const retained = previous?.value ?? archive;
  try {
    const incoming = await refresh();
    if (incoming.symbol !== archive.symbol || (!incoming.forward && !incoming.trailing)) return retained;
    const value = { ...incoming, forward: incoming.forward ?? retained.forward, trailing: incoming.trailing ?? retained.trailing };
    cache.set(archive.symbol, { value, expires: Date.now() + 60 * 60 * 1000 });
    return value;
  } catch {
    cache.set(archive.symbol, { value: retained, expires: Date.now() + 5 * 60 * 1000 });
    return retained;
  }
}
