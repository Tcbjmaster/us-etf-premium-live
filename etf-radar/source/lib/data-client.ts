/// <reference types="vite/client" />
/** Browser data access shared by the server-backed and GitHub Pages builds. */

export const archiveMode = import.meta.env?.VITE_DATA_MODE === 'archive';
export const archiveNotice = 'GitHub Pages 定时快照：后台采集后自动发布，页面检查新发布的数据。行情、净值与市盈率分别保留来源日期；定时采集和自动刷新不等于秒级实时行情。';

/** Leading slashes refer to this app, including when it lives in nested Pages paths. */
export function resolveAssetUrl(path: string, baseUrl: string, documentBaseURI: string) {
  return new URL(path.replace(/^\/+/, ''), new URL(baseUrl, documentBaseURI)).href;
}

export function assetUrl(path: string) {
  return resolveAssetUrl(path, import.meta.env?.BASE_URL ?? '/', document.baseURI);
}

type ClientOptions = {
  archive: boolean;
  baseUrl: string;
  documentBaseURI: string;
  fetchImpl?: typeof fetch;
};
type JsonRecord = Record<string, any>;

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

function markArchive(payload: JsonRecord) {
  return { ...payload, snapshot: true, stale: true, dataMode: 'archive' };
}

/** Injected fetch and base make the subdirectory and offline contracts testable. */
export function createDataClient(options: ClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async function request(path: string, init?: RequestInit): Promise<Response> {
    const target = new URL(path, 'https://etf-radar.invalid/');
    if (target.origin !== 'https://etf-radar.invalid' || !path.startsWith('/')) {
      return jsonResponse({ error: '数据客户端只处理本站路径。' }, 400);
    }
    const local = (name: string) => resolveAssetUrl(name, options.baseUrl, options.documentBaseURI);
    if (!options.archive) return fetchImpl(local(path), init);
    if (init?.method && init.method.toUpperCase() !== 'GET') {
      return jsonResponse({ error: '归档模式只支持读取数据。' }, 405);
    }

    let file = target.pathname.startsWith('/data/') ? target.pathname : '';
    let select: (payload: JsonRecord) => JsonRecord = payload => payload;
    if (target.pathname === '/api/market') file = '/data/market.json';
    else if (target.pathname === '/api/history' || target.pathname === '/api/decision-history') {
      const market = target.searchParams.get('market') ?? 'nasdaq';
      const days = Number(target.searchParams.get('days') ?? 800);
      if (!['nasdaq', 'sp500'].includes(market) || !Number.isInteger(days) || days < 1 || days > 800) {
        return jsonResponse({ error: '归档历史的市场或天数无效。' }, 400);
      }
      file = `/data/${target.pathname.slice(5)}-${market}.json`;
      select = payload => {
        if (days === 800) return payload;
        const groups = new Map<string, JsonRecord[]>();
        for (const row of payload.rows ?? []) {
          const group = groups.get(row.code) ?? [];
          group.push(row);
          groups.set(row.code, group);
        }
        const rows = [...groups.values()].flatMap(group => group.sort((a, b) => a.date.localeCompare(b.date)).slice(-days));
        const coverage = Object.fromEntries([...groups].map(([code, group]) => {
          const selected = group.sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
          return [code, { start: selected[0]?.date, end: selected.at(-1)?.date, count: selected.length }];
        }));
        return { ...payload, rows: rows.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code)), coverage };
      };
    } else if (target.pathname === '/api/volatility') {
      const view = target.searchParams.get('view');
      if (view && view !== 'quotes') return jsonResponse({ error: '未知的指数归档视图。' }, 400);
      file = '/data/volatility.json';
      if (view === 'quotes') select = payload => ({
        quotes: (payload.series ?? []).flatMap((series: JsonRecord) => series.quote ? [series.quote] : []),
        fetchedAt: payload.quoteFetchedAt ?? payload.fetchedAt, errors: payload.errors,
      });
    } else if (target.pathname === '/api/valuation' || target.pathname === '/api/valuation-summary') {
      const symbol = target.searchParams.get('symbol') ?? 'SPX';
      if (!['SPX', 'NDX'].includes(symbol)) return jsonResponse({ error: '未知的估值指数。' }, 400);
      if (target.pathname === '/api/valuation') file = `/data/valuation-${symbol === 'SPX' ? 'sp' : 'ndx'}.json`;
      else { file = '/data/valuation-summary.json'; select = payload => payload[symbol]; }
    }
    if (!file || !file.endsWith('.json')) return jsonResponse({ error: '静态归档不提供此数据接口。' }, 404);
    const fileUrl = new URL(local(file));
    fileUrl.searchParams.set('_v', String(Math.floor(Date.now() / 60_000)));
    const response = await fetchImpl(fileUrl.href, { ...init, cache: 'no-store' });
    if (!response.ok) return response;
    const payload = select(await response.json());
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return jsonResponse({ error: '归档数据格式无效。' }, 502);
    return jsonResponse(markArchive(payload));
  };
}

export function dataFetch(path: string, init?: RequestInit) {
  return createDataClient({ archive: archiveMode, baseUrl: import.meta.env?.BASE_URL ?? '/', documentBaseURI: document.baseURI })(path, init);
}
