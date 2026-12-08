import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';

const here = dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function json(res, status, body, method, cache = 'no-store') {
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Content-Length': bytes.length, 'Cache-Control': cache });
  res.end(method === 'HEAD' ? undefined : bytes);
}

/** Slice each fund independently; do not mix dates or rewrite source timestamps. */
function historyWindow(result, days) {
  const groups = new Map();
  for (const row of result.rows) {
    const group = groups.get(row.code) ?? [];
    group.push(row);
    groups.set(row.code, group);
  }
  const rows = [];
  const coverage = {};
  for (const [code, group] of groups) {
    const trimmed = group.sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
    rows.push(...trimmed);
    if (trimmed.length) coverage[code] = { start: trimmed[0].date, end: trimmed.at(-1).date, count: trimmed.length };
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  return { ...result, rows, coverage };
}

/** 09:30 Shanghai (01:30 UTC), Tuesday to Saturday after a US trading day. */
export function nextValuationRun(now = new Date()) {
  const next = new Date(now);
  next.setUTCHours(1, 30, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() < 2) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** Native Node HTTP server. Inject providers for deterministic tests. */
export async function createRadarServer(options = {}) {
  const publicDirectory = await realpath(options.publicDirectory ?? resolve(here, 'public'));
  const providers = options.providers ?? await import('./server/market-data.mjs');
  const logger = options.logger ?? console;
  // Node owns these requests for the entire process lifetime. Coalescing is safe
  // here; it must not be copied to the request-scoped Cloudflare Worker version.
  const pending = new Map();
  const snapshots = new Map();
  function singleFlight(key, operation) {
    if (!pending.has(key)) {
      const promise = Promise.resolve().then(operation).finally(() => pending.delete(key));
      pending.set(key, promise);
    }
    return pending.get(key);
  }
  async function snapshot(name) {
    if (!snapshots.has(name)) {
      const value = JSON.parse(await readFile(resolve(publicDirectory, 'data', name), 'utf8'));
      snapshots.set(name, value);
    }
    return snapshots.get(name);
  }
  async function market() {
    return singleFlight('market', async () => {
      let result;
      try {
        result = await providers.getMarket();
        if (result.quotes?.some(q => Number.isFinite(q.price) && q.price > 0)) return result;
      } catch { /* A dated archive is the explicit fallback, never demo data. */ }
      const archived = await snapshot('market.json');
      if (!archived.quotes?.some(q => Number.isFinite(q.price) && q.price > 0)) throw new Error('No quote snapshot');
      return { ...archived, stale: true, snapshot: true, errors: [...(result?.errors ?? []), '在线行情暂不可用；显示归档数据，请查看原始行情时间。'] };
    });
  }
  async function history(group, decision = false) {
    // Always collect at most two full historical datasets, even when visitors
    // request different window lengths. The underlying data module caches them.
    return singleFlight(`${decision ? "decision-history" : "history"}:${group}`, async () => {
      let result;
      try {
        result = await (decision ? providers.getDecisionHistory(group, 800) : providers.getHistory(group, 800));
        if (result.rows?.length) return result;
      } catch { /* Preserve the archive's original fetchedAt and NAV dates. */ }
      const archived = await snapshot(`${decision ? "decision-history" : "history"}-${group}.json`);
      if (!archived.rows?.length) throw new Error('No history snapshot');
      return { ...archived, stale: true, snapshot: true, partial: true, errors: [...(result?.errors ?? []), '在线历史数据暂不可用；显示归档记录，原始日期保持不变。'] };
    });
  }
  async function volatility(view) {
    return singleFlight(`volatility:${view}`, async () => {
      let result;
      try {
        const indexProviders = options.volatilityProviders ?? (options.providers ? providers : await import('./server/volatility-data.mjs'));
        result = await (view === 'quotes' ? indexProviders.getVolatilityQuotes() : indexProviders.getVolatility());
        const valid = view === 'quotes' ? result.quotes?.some(q => Number.isFinite(q.value) && q.value > 0) : result.series?.some(s => s.history?.length);
        if (valid) return result;
      } catch { /* An archive is allowed only with its original source timestamps. */ }
      const archived = await snapshot('volatility.json');
      const errors = [...(result?.errors ?? []), '指数在线数据暂不可用；保留归档及原始行情时间。'];
      if (view === 'quotes') return { quotes: archived.series.flatMap(s => s.quote ? [s.quote] : []), fetchedAt: archived.fetchedAt, stale: true, snapshot: true, errors };
      return { ...archived, stale: true, snapshot: true, errors };
    });
  }

  const valuationDirectory = options.valuationDirectory ?? process.env.VALUATION_DATA_DIR ?? resolve(here, 'state', 'valuations');
  const valuationArchives = new Map();
  const valuationAttempts = new Map();
  const persistedValuations = new Set();
  const valuationFile = symbol => resolve(valuationDirectory, 'valuation-' + symbol.toLowerCase() + '.json');
  async function valuationArchiveStatus(symbol) {
    const attempt = valuationAttempts.get(symbol);
    try {
      const file = valuationFile(symbol);
      const [contents, fileStat] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
      const data = JSON.parse(contents);
      const tracks = {};
      for (const key of ['trailing', 'forward', 'dailyTrailing']) {
        const track = data[key];
        if (!track) continue;
        tracks[key] = { method: track.id, count: track.history.length, firstDate: track.history[0]?.date ?? null,
          lastDate: track.history.at(-1)?.date ?? null, latestValue: track.history.at(-1)?.value ?? null };
      }
      return {
        symbol, durable: true, lastAttemptAt: attempt?.date ?? null, lastPersistedAt: fileStat.mtime.toISOString(),
        sourceFetchedAt: data.fetchedAt, status: attempt?.storageError ? 'storage-unavailable' : attempt?.status ?? (data.stale ? 'partial' : 'ready'),
        warnings: attempt?.warnings ?? data.warnings, tracks,
      };
    } catch (error) {
      return { symbol, durable: false, status: error.code === 'ENOENT' ? 'empty' : 'storage-unavailable',
        lastAttemptAt: attempt?.date ?? null, lastPersistedAt: null, tracks: {}, warnings: attempt?.warnings ?? [] };
    }
  }

  async function valuation(symbol) {
    return singleFlight('valuation:' + symbol, async () => {
      const { readValuation, combineTrack } = options.valuationService ?? await import('./server/valuation-service.mjs');
      const file = valuationFile(symbol);
      let archive = valuationArchives.get(symbol);
      if (!archive) {
        archive = await snapshot(symbol === 'SPX' ? 'valuation-sp.json' : 'valuation-ndx.json');
        try {
          const stored = JSON.parse(await readFile(file, 'utf8'));
          if (stored.symbol !== symbol || !Number.isFinite(Date.parse(stored.fetchedAt)) ||
              !Array.isArray(stored.trailing?.history) || !Array.isArray(stored.forward?.history)) {
            throw new Error('invalid stored valuation');
          }
          // A new package may add history. Merge only matching methodologies.
          const retained = { ...archive };
          for (const key of ['trailing', 'forward', 'dailyTrailing']) {
            if (!archive[key] || !Array.isArray(stored[key]?.history) || archive[key].id !== stored[key].id) continue;
            retained[key] = Date.parse(stored.fetchedAt) >= Date.parse(archive.fetchedAt)
              ? combineTrack(archive[key], stored[key]) : combineTrack(stored[key], archive[key]);
          }
          if (stored.trailing.id === archive.trailing.id && stored.forward.id === archive.forward.id &&
              Date.parse(stored.fetchedAt) > Date.parse(archive.fetchedAt)) retained.fetchedAt = stored.fetchedAt;
          archive = retained;
          const complete = ['trailing', 'forward', 'dailyTrailing'].every(key => !retained[key] ||
            (retained[key].id === stored[key]?.id && retained[key].history.length === stored[key]?.history?.length));
          if (complete && retained.fetchedAt === stored.fetchedAt) persistedValuations.add(symbol);
        } catch (error) {
          if (error.code !== 'ENOENT') logger.error('Unable to load stored valuation', symbol, error.message);
        }
        valuationArchives.set(symbol, archive);
      }
      const refresh = options.valuationProviders?.[symbol] ?? (symbol === 'SPX'
        ? (await import('./server/valuation-sp.mjs')).getSpValuation
        : (await import('./server/valuation-ndx.mjs')).getNdxValuation);
      let checked = false;
      let failed = false;
      const result = await readValuation(symbol, archive, async () => {
        checked = true;
        try { return await refresh(); }
        catch (error) { failed = true; throw error; }
      });
      if (checked) valuationAttempts.set(symbol, {
        date: new Date().toISOString(), status: failed ? 'source-unavailable' : result.stale ? 'partial' : 'ready',
        warnings: result.warnings,
      });
      // On first start also preserve the packaged observations when an upstream is offline.
      if ((!persistedValuations.has(symbol) || result.fetchedAt !== archive.fetchedAt) &&
          result.trailing.history.length && result.forward.history.length) {
        const temporary = file + '.' + randomUUID() + '.tmp';
        try {
          await mkdir(valuationDirectory, { mode: 0o750, recursive: true });
          await writeFile(temporary, JSON.stringify(result), { mode: 0o600 });
          await rename(temporary, file);
          valuationArchives.set(symbol, result);
          persistedValuations.add(symbol);
          const attempt = valuationAttempts.get(symbol);
          if (attempt) attempt.storageError = false;
        } catch (error) {
          // Future requests retry the durable write; readValuation also retains its in-memory cache.
          const attempt = valuationAttempts.get(symbol) ?? { date: null, warnings: result.warnings };
          valuationAttempts.set(symbol, { ...attempt, storageError: true });
          logger.error('Unable to persist valuation', symbol, error.message);
        } finally {
          await rm(temporary, { force: true }).catch(() => {});
        }
      }
      return result;
    });
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return json(res, 405, { error: '仅支持 GET 和 HEAD 请求。' }, req.method);
    }
    try {
      // Validate the original path before URL normalization can erase '..'.
      const rawPath = (req.url ?? '/').split('?')[0];
      let pathname;
      try { pathname = decodeURIComponent(rawPath); }
      catch { return json(res, 400, { error: '无效网址。' }, req.method); }
      if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(segment => segment.startsWith('.'))) {
        return json(res, 404, { error: '页面不存在。' }, req.method);
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (pathname === '/healthz') return json(res, 200, { status: 'ok', service: 'etf-premium-radar' }, req.method);
      if (pathname === '/api/valuation-summary') {
        const symbol = url.searchParams.get('symbol') ?? 'SPX';
        if (!['SPX', 'NDX'].includes(symbol)) return json(res, 400, { error: 'symbol 只能为 SPX 或 NDX。' }, req.method);
        const result = await singleFlight('valuation-summary:' + symbol, async () => {
          const { getValuationSummary } = await import('./server/valuation-summary.mjs');
          const { readValuationSummary } = await import('./server/valuation-summary-service.mjs');
          const archives = await snapshot('valuation-summary.json');
          return readValuationSummary(archives[symbol], () => getValuationSummary(symbol));
        });
        return json(res, 200, result, req.method, 'public, max-age=300');
      }
      if (pathname === '/api/valuation-archive') {
        const symbol = url.searchParams.get('symbol');
        const view = url.searchParams.get('view') ?? 'sync';
        if (!['SPX','NDX'].includes(symbol) || !['sync','latest'].includes(view)) {
          return json(res, 400, { error: 'symbol 可选 SPX、NDX，view 可选 sync、latest。' }, req.method);
        }
        if (view === 'sync') await valuation(symbol);
        const record = await valuationArchiveStatus(symbol);
        const failed = !record.durable || ['source-unavailable','storage-unavailable'].includes(record.status);
        return json(res, view === 'sync' && failed ? 503 : 200, record, req.method);
      }
      if (pathname === '/api/valuation') {
        const symbol = url.searchParams.get('symbol') ?? 'SPX';
        if (!['SPX', 'NDX'].includes(symbol)) return json(res, 400, { error: 'symbol 只能为 SPX 或 NDX。' }, req.method);
        const data = await valuation(symbol);
        return json(res, 200, data, req.method, data.stale ? 'no-cache' : 'public, max-age=120');
      }
      if (pathname === '/api/volatility') {
        const view = url.searchParams.get('view') ?? 'all';
        if (!['all', 'quotes'].includes(view)) return json(res, 400, { error: 'view 只能为 all 或 quotes。' }, req.method);
        try {
          const data = await volatility(view);
          return json(res, 200, data, req.method, data.stale ? 'no-cache' : 'public, max-age=30, stale-while-revalidate=30');
        } catch {
          return json(res, 503, { series: [], quotes: [], errors: ['指数数据暂不可用，请稍后刷新。'] }, req.method);
        }
      }
      if (pathname === '/api/market') {
        try {
          const data = await market();
          return json(res, 200, data, req.method, data.stale ? 'no-cache' : 'public, max-age=30, stale-while-revalidate=30');
        } catch {
          return json(res, 503, { quotes: [], errors: ['行情暂不可用，请稍后刷新。'], source: [] }, req.method);
        }
      }
      if (pathname === '/api/history' || pathname === '/api/decision-history') {
        const decision = pathname === '/api/decision-history';
        const group = url.searchParams.get('market') ?? 'nasdaq';
        const days = Number(url.searchParams.get('days') ?? '780');
        if (!['nasdaq', 'sp500'].includes(group) || !Number.isInteger(days) || days < 1 || days > 800) {
          return json(res, 400, { error: 'market 只能为 nasdaq 或 sp500；days 须为 1–800 的整数。' }, req.method);
        }
        try {
          const data = historyWindow(await history(group, decision), days);
          const cache = data.stale ? 'no-cache' : data.partial || data.errors?.length ? 'public, max-age=30' : 'public, max-age=300, stale-while-revalidate=300';
          return json(res, 200, data, req.method, cache);
        } catch {
          return json(res, 503, { rows: [], errors: ['历史数据暂不可用，请稍后刷新。'], coverage: {}, source: [], basis: decision ? 'previous_available_nav' : 'same_day_close_nav' }, req.method);
        }
      }
      if (pathname.startsWith('/api/') || pathname === '/api') return json(res, 404, { error: '接口不存在。' }, req.method);

      let candidate = resolve(publicDirectory, `.${pathname}`);
      let info;
      try { info = await stat(candidate); }
      catch { /* Only page paths may fall back to the app shell. */ }
      if (info?.isDirectory()) candidate = resolve(candidate, 'index.html');
      else if (!info && !extname(pathname) && !pathname.startsWith('/data/') && !pathname.startsWith('/assets/')) candidate = resolve(publicDirectory, 'index.html');
      let canonical;
      try { canonical = await realpath(candidate); info = await stat(canonical); }
      catch { return json(res, 404, { error: '资源不存在。' }, req.method); }
      if (!canonical.startsWith(publicDirectory + sep) || !info.isFile()) return json(res, 404, { error: '资源不存在。' }, req.method);
      const extension = extname(canonical).toLowerCase();
      const immutable = pathname.startsWith('/assets/') && /-[a-zA-Z0-9_-]{8,}\.[^.]+$/.test(pathname);
      res.writeHead(200, {
        'Content-Type': MIME[extension] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : extension === '.html' ? 'no-cache' : 'public, max-age=300',
        'Last-Modified': info.mtime.toUTCString(),
      });
      if (req.method === 'HEAD') return res.end();
      await pipeline(createReadStream(canonical), res);
    } catch (error) {
      if (req.destroyed || res.destroyed) return;
      logger.error('Request failed:', error instanceof Error ? error.message : 'unknown error');
      if (!res.headersSent) json(res, 500, { error: '服务暂时不可用。' }, req.method);
      else res.destroy();
    }
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
  if (options.backgroundValuations ?? !options.providers) {
    let timer;
    const collect = () => {
      for (const symbol of ['SPX', 'NDX']) {
        valuation(symbol).catch(error => logger.error('Background valuation failed', symbol, error.message));
      }
    };
    const schedule = () => {
      timer = setTimeout(() => { collect(); schedule(); }, nextValuationRun().getTime() - Date.now());
      timer.unref();
    };
    server.once('listening', () => { collect(); schedule(); });
    server.once('close', () => clearTimeout(timer));
  }
  return server;
}

export function listenConfiguration(env = process.env) {
  const host = env.HOST || '0.0.0.0';
  const portText = env.PORT || '8080';
  const port = Number(portText);
  if (!/^[a-zA-Z0-9.:[\]_-]+$/.test(host) || /[\r\n\s]/.test(host)) throw new Error('HOST must be a valid hostname or IP address');
  if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
  return { host, port };
}

if (process.argv[1] && pathToFileURL(isAbsolute(process.argv[1]) ? process.argv[1] : resolve(process.argv[1])).href === import.meta.url) {
  const { host, port } = listenConfiguration();
  const server = await createRadarServer();
  server.listen(port, host, () => console.log(`ETF premium radar listening on ${host}:${port}`));
  server.on('error', error => { console.error(`Unable to start: ${error.message}`); process.exitCode = 1; });
  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    server.close(() => { process.exitCode = 0; });
    const timer = setTimeout(() => { server.closeAllConnections(); }, 10_000);
    timer.unref();
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
