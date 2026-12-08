import type { IndexValuation, PeObservation, PeSource } from './valuation-types';
import type { HomPayload } from './valuation-hom';
// @ts-expect-error Native Node type stripping requires an explicit source extension.
import { homDaily, homJsonUrl, homSource, homTerms } from './valuation-hom.ts';

const shillerCsv = 'https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv';
const dailyJson = homJsonUrl('SPX');
const shillerSource: PeSource = { name: 'Robert Shiller · 美国股市历史数据', url: 'https://shillerdata.com/' };
const datasetSource: PeSource = { name: 'Open Knowledge · 标普500月度数据（PDDL 1.0）', url: 'https://datahub.io/core/s-and-p-500' };
const dailySource = homSource('SPX');

type AttributedValuation = IndexValuation & {
  _license?: string;
  _attribution?: string;
  _canonical?: string;
  _terms?: string;
};

function validDate(value: unknown, today: string): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function actualPe(csv: string, today: string): PeObservation[] {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const fields = header.replace(/^\uFEFF/, '').split(',');
  const columns = ['Date', 'SP500', 'Earnings'].map(name => fields.indexOf(name));
  if (columns.includes(-1)) return [];
  const history = new Map<string, number>();
  for (const line of lines) {
    const cells = line.split(',');
    // The upstream ISO date names a month. Put the completed monthly average at month end.
    const month = cells[columns[0]];
    if (!validDate(month, today) || !month.endsWith('-01') || month < '1957-03-01') continue;
    const [year, monthNumber] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
    const price = Number(cells[columns[1]]);
    const earnings = Number(cells[columns[2]]);
    const pe = price / earnings;
    if (date <= today && price > 0 && earnings > 0 && Number.isFinite(pe)) {
      history.set(date, Number(pe.toFixed(6)));
    }
  }
  return Array.from(history, ([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Only the publisher's own redistributable series enter this site's API and archive. */
export function buildSpValuation(csv: string, daily: HomPayload | null, fetchedAt = new Date().toISOString()): AttributedValuation {
  const today = fetchedAt.slice(0, 10);
  const trailing = actualPe(csv, today);
  const { dailyTrailing, forward } = homDaily('SPX', daily, today);
  const trailingReference = dailyTrailing?.history.at(-1);
  if (!trailing.length && !dailyTrailing && !forward.length) throw new Error('标普500估值数据源均未返回有效观测');
  const warnings: string[] = [];
  if (!trailing.length) warnings.push('标普500月度盈利数据暂未更新，保留上次取得的月度读数。');
  if (!dailyTrailing) warnings.push('标普500日度滚动市盈率暂未更新，保留最近一次有效读数。');
  if (!forward.length) warnings.push('标普500每日远期估值暂未更新，保留最近一次有效读数。');
  return {
    symbol: 'SPX', fetchedAt, warnings, stale: warnings.length > 0,
    _license: daily?._license ?? 'History of Market (historyofmarket.com) 的自算估值数据采用 CC BY 4.0。来源和使用条款见 _canonical、_terms。Shiller 月数据采用 ODC-PDDL-1.0。',
    _attribution: daily?._attribution ?? dailySource.name,
    _canonical: dailyJson, _terms: homTerms.url,
    ...(dailyTrailing ? { dailyTrailing } : {}),
    trailing: {
      id: 'spx-shiller-monthly-reported-ttm', basis: '月均指数 ÷ 已报告的过去四季每股盈利',
      history: trailing, frequency: 'monthly', sources: [shillerSource, datasetSource, dailySource],
      notes: [
        '月末日期标记观测月份。分子取月均指数点位，分母取过去四季盈利。原始数据在季度之间对盈利作月度插值。',
        '历史回看使用当前可得的数据版本，可能包含事后修订。财报公布有时滞，因此这条曲线通常晚于指数行情。',
        '独立日度参考按成份股市值及最近十二个月盈利汇总，单独标示于主月度序列之外。',
      ],
      ...(trailingReference ? { reference: { ...trailingReference, basis: '成份股加权日度 TTM 参考', source: dailySource } } : {}),
    },
    forward: {
      id: 'spx-hom-etf-holdings-fy1fy2-daily', basis: '未来12个月预测 · ETF持仓加权估算',
      history: forward, frequency: 'daily', sources: [dailySource, homTerms],
      notes: [
        '日度估算按已披露的 ETF 持仓加权，结合当时第一、第二预测财年盈利推算未来十二个月。日期为估值观测日。',
        '日度曲线保留来源公布的每条有效观测，远期盈利预测与滚动盈利采用各自的估值日期。',
        '另可查看来源方自1990年起的终端一致预期周度历史图，两种估算口径分别统计。',
      ],
      embedUrl: 'https://historyofmarket.com/embed/forward-pe?lang=en&theme=light',
    },
  };
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url, {
    headers: { Accept: url === shillerCsv ? 'text/csv,*/*' : 'application/json', 'User-Agent': 'ETF valuation research (public data)' },
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`估值数据源返回 HTTP ${response.status}`);
  return response;
}

export async function getSpValuation(): Promise<IndexValuation> {
  const [monthly, daily] = await Promise.allSettled([
    download(shillerCsv).then(response => response.text()),
    download(dailyJson).then(response => response.json() as Promise<HomPayload>),
  ]);
  return buildSpValuation(monthly.status === 'fulfilled' ? monthly.value : '', daily.status === 'fulfilled' ? daily.value : null);
}
