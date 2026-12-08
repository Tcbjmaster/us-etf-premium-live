import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error Native Node type stripping requires a source extension.
import { readValuation } from '../lib/valuation-service.ts';
import type { IndexValuation, PeTrack, ValuationSymbol } from '../lib/valuation-types.ts';

const sample = (id: string): PeTrack => ({
  id, basis: id, history: [{ date: '2023-04-28', value: 20 }], sources: [{ name: 'dataset', url: 'https://example.org/data' }], notes: [],
});
const archive = (symbol: ValuationSymbol): IndexValuation => ({
  symbol, fetchedAt: '2023-04-28T20:00:00Z', trailing: sample('trailing'), forward: sample('forward'), warnings: [],
});
test('retains old dates and the source when either provider is unavailable', async () => {
  const saved = { ...archive('NDX'), dailyTrailing: sample('daily') };
  const value = await readValuation('NDX', saved, async () => ({
    ...saved, trailing: { ...saved.trailing, history: [{ date: '2023-05-31', value: 21 }] },
    dailyTrailing: undefined, forward: { ...saved.forward, sources: [], history: [] }, stale: true,
  }));
  assert.equal(value.trailing.history.length, 2);
  assert.deepEqual(value.forward, saved.forward);
  assert.deepEqual(value.dailyTrailing, saved.dailyTrailing);
});
test('a changed earnings methodology starts a separate valuation history', async () => {
  const saved = archive('SPX');
  const revised = { ...sample('new-method'), history: [{ date: '2023-05-31', value: 18 }] };
  const result = await readValuation('SPX', saved, async () => ({ ...saved, forward: revised }));
  assert.deepEqual(result.forward.history, revised.history);
});
