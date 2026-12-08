import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { getSpValuation } from '../lib/valuation-sp.ts';
import { readValuation } from '../lib/valuation-service.ts';

const archive = new URL('../public/data/valuation-sp.json', import.meta.url);
const previous = await readFile(archive, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const update = await getSpValuation();
const next = previous ? await readValuation('SPX', previous, async () => update) : update;
if (next.trailing.history.length < 360 || !next.dailyTrailing?.history.length || !next.forward.history.length) {
  throw new Error('标普估值来源不足以生成完整归档。');
}
const temp = new URL(`valuation-sp.${randomUUID()}.tmp`, archive);
try {
  await writeFile(temp, JSON.stringify(next) + '\n', { flag: 'wx' });
  await rename(temp, archive);
} finally {
  await rm(temp, { force: true });
}
console.log(JSON.stringify({
  symbol: next.symbol, fetchedAt: next.fetchedAt, warnings: next.warnings,
  trailing: next.trailing.history.at(-1), dailyTrailing: next.dailyTrailing.history.at(-1), forward: next.forward.history.at(-1),
}));
