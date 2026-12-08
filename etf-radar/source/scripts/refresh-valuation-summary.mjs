import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = new URL('../public/data/valuation-summary.json', import.meta.url);
const previous = await readFile(file, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return {};
  throw error;
});
const runtime = await createServer({
  root, configFile: false, appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
});
const temp = new URL(`valuation-summary.${randomUUID()}.tmp`, file);
try {
  const { getValuationSummary } = await runtime.ssrLoadModule('/lib/valuation-summary.ts');
  const symbols = ['SPX', 'NDX'];
  const results = await Promise.allSettled(symbols.map(symbol => getValuationSummary(symbol)));
  const next = { ...previous };
  let refreshed = false;
  for (const [index, result] of results.entries()) {
    const symbol = symbols[index];
    if (result.status === 'fulfilled') {
      next[symbol] = result.value;
      refreshed = true;
    } else {
      console.warn(symbol, result.reason?.message);
    }
  }
  if (!refreshed || symbols.some(symbol => !next[symbol]?.forward?.windows?.length)) {
    throw new Error('未取得足够的历史估值统计，保留原归档。');
  }
  await writeFile(temp, JSON.stringify(next) + '\n', { flag: 'wx' });
  await rename(temp, file);
  for (const symbol of symbols) {
    const item = next[symbol].forward;
    console.log(symbol, next[symbol].fetchedAt, item.latest, item.windows.at(-1));
  }
} finally {
  await runtime.close();
  await rm(temp, { force: true });
}
