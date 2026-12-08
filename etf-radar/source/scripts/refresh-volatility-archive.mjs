import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { getVolatility } from '../lib/volatility-data.ts';

const result = await getVolatility();
for (const series of result.series) {
  const earliest = series.symbol === 'VXN' ? '2001-02-02' : '1996-01-02';
  if (!series.coverage.start || series.coverage.start > earliest || series.coverage.count < 5000) throw new Error(`${series.symbol} 历史覆盖不足，原归档保持不变`);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'public/data/volatility.json');
await writeFile(`${target}.tmp`, JSON.stringify(result));
await rename(`${target}.tmp`, target);
console.log(JSON.stringify({ path: target, fetchedAt: result.fetchedAt, errors: result.errors, series: result.series.map(s => ({ symbol: s.symbol, coverage: s.coverage, quote: s.quote })) }, null, 2));
