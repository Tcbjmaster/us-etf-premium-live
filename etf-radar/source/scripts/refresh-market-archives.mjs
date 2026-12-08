import { writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMarket, getHistory, getDecisionHistory, DATA_FUNDS } from '../lib/market-data.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tasks = [
  ['market', () => getMarket()],
  ['history-nasdaq', () => getHistory('nasdaq', 800)],
  ['decision-history-nasdaq', () => getDecisionHistory('nasdaq', 800)],
  ['history-sp500', () => getHistory('sp500', 800)],
  ['decision-history-sp500', () => getDecisionHistory('sp500', 800)],
];
for (const [name, run] of tasks) {
  const data = await run();
  const records = data.rows ?? data.quotes?.filter(row => row.price > 0) ?? [];
  const group = name.endsWith('-nasdaq') ? 'nasdaq' : name.endsWith('-sp500') ? 'sp500' : null;
  const expected = DATA_FUNDS.filter(fund => !group || fund.market === group).map(fund => fund.code);
  const present = new Set(records.map(row => row.code));
  if (!records.length || expected.some(code => !present.has(code)) || data.stale) {
    throw new Error(`${name}: incomplete refresh; existing archive retained. ${JSON.stringify(data.errors)}`);
  }
  const target = resolve(root, 'public/data', `${name}.json`);
  await writeFile(`${target}.tmp`, JSON.stringify(data));
  await rename(`${target}.tmp`, target);
  console.log(JSON.stringify({ name, records: records.length, fetchedAt: data.fetchedAt, errors: data.errors, coverage: data.coverage }));
}
