import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

const dataRoot = new URL('../public/data/', import.meta.url);
const readArchive = async name => JSON.parse(await readFile(new URL(name, dataRoot), 'utf8'));
const instruments = [
  { symbol: 'SPX', name: '标普500', folder: 'sp500', archive: 'valuation-sp.json', panel: '/sp500/forward-pe/' },
  { symbol: 'NDX', name: '纳斯达克100', folder: 'ndx', archive: 'valuation-ndx.json', panel: '/nasdaq/ndx-forward-pe/' },
];
const ink = { price: '#2563ab', trailing: '#117d70', forward: '#ac5d11', model: '#8046a0' };
const ticks = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const numbers = value => value.toFixed(1);
const escape = value => String(value).replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]
));

function monthly(rows, valueKey) {
  const result = new Map();
  for (const row of rows) {
    const date = row?.date;
    const value = row?.[valueKey];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value) || value <= 0) continue;
    const time = Date.parse(date);
    if (!Number.isFinite(time) || time > Date.now() || new Date(time).toISOString().slice(0, 10) !== date) continue;
    const month = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
    const old = result.get(month);
    if (!old || date >= old.date) result.set(month, { month, date, value });
  }
  return Array.from(result.values()).sort((a, b) => a.month - b.month);
}

function scaleMaximum(values) {
  const candidate = Math.max(...values) / 4;
  const power = 10 ** Math.floor(Math.log10(candidate));
  const unit = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].find(factor => factor * power >= candidate);
  return 4 * unit * power;
}

function drawSeries(points, x, y, color, dashed) {
  let path = '';
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const fresh = i === 0 || point.month - points[i - 1].month > 1;
    path += `${fresh ? 'M' : 'L'}${numbers(x(point.month))},${numbers(y(point.value))}`;
  }
  if (!points.length) return '';
  const last = points.at(-1);
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${dashed ? 3.2 : 2.05}" ${dashed ? 'stroke-dasharray="4 3"' : ''} stroke-linecap="round" stroke-linejoin="round"/><circle cx="${numbers(x(last.month))}" cy="${numbers(y(last.value))}" r="2.7" fill="${color}"/>`;
}

function legend(x, y, color, title, dashed = false) {
  return `<line x1="${x}" x2="${x + 24}" y1="${y - 5}" y2="${y - 5}" stroke-width="3" stroke="${color}" ${dashed ? 'stroke-dasharray="5 4"' : ''}/><text x="${x + 31}" y="${y}" class="legend">${escape(title)}</text>`;
}

async function render(definition, priceArchive) {
  const { symbol, name, folder, archive, panel } = definition;
  const provider = 'https://historyofmarket.com';
  const canonical = provider + '/api/' + folder + '/forward-pe.json';
  const [local, response] = await Promise.all([
    readArchive(archive),
    fetch(canonical, {
      headers: { Accept: 'application/json', 'User-Agent': 'ETF valuation research (public data)' },
      signal: AbortSignal.timeout(20000),
    }),
  ]);
  if (!response.ok) throw new Error(`${symbol}: provider returned HTTP ${response.status}`);
  // Terminal observations exist only in this process. Export the credited
  // visual at display precision, never the source dataset or exact values.
  const source = await response.json();
  if (source._canonical !== canonical || !source._attribution ||
      !/display only/i.test(source._license_exceptions?.forward ?? '') ||
      !Array.isArray(source.forward) || source.forward.length < 500) throw new Error(`${symbol}: invalid display data`);
  const instrument = priceArchive.series.find(row => row.symbol === symbol);
  if (!instrument || local.symbol !== symbol) throw new Error(`${symbol}: missing index archive`);
  const series = [
    monthly(instrument.history, 'close'), monthly(local.trailing.history, 'value'),
    monthly(source.forward, 'value'), monthly(local.forward.history, 'value'),
  ];
  if (series.some(rows => !rows.length)) throw new Error(`${symbol}: incomplete figure`);
  const end = Math.max(...series.map(rows => rows.at(-1).month));
  const start = end - 360;
  const data = series.map(rows => rows.filter(row => row.month >= start));
  const asOf = data.map(rows => rows.at(-1).date).sort().at(-1);
  const leftMax = scaleMaximum(data[0].map(row => row.value));
  const rightMax = scaleMaximum(data.slice(1).flat().map(row => row.value));
  const bounds = { left: 82, right: 708, top: 139, bottom: 344 };
  const x = month => bounds.left + (month - start) / (end - start) * (bounds.right - bounds.left);
  const y = (value, max) => bounds.bottom - value / max * (bounds.bottom - bounds.top);
  const grid = Array.from({ length: 5 }, (_, tick) => {
    const fraction = tick / 4;
    const ordinate = numbers(y(fraction * leftMax, leftMax));
    return `<line x1="${bounds.left}" x2="${bounds.right}" y1="${ordinate}" y2="${ordinate}" stroke="#dde5ed"/><text class="tick" x="${bounds.left - 11}" y="${Number(ordinate) + 5}" text-anchor="end">${ticks.format(leftMax * fraction)}</text><text class="tick" x="${bounds.right + 11}" y="${Number(ordinate) + 5}">${ticks.format(rightMax * fraction)}</text>`;
  }).join('');
  const years = [];
  for (let i = 0; i <= 6; i++) {
    const month = start + 60 * i;
    years.push(`<text class="tick ${i % 2 === 1 ? 'minor' : ''}" x="${numbers(x(month))}" y="369" text-anchor="middle">${Math.floor(month / 12)}</text>`);
  }
  const links = local.trailing.sources;
  const trailingSource = links[0];
  const panelUrl = provider + panel;
  const trailingLabel = symbol === 'SPX' ? '滚动 PE' : '滚动 PE（周度月均）';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="780" height="456" viewBox="0 0 780 456" role="img" aria-labelledby="title desc">
<title id="title">${name}指数与市盈率历史归档图</title>
<desc id="desc">左轴为指数月度收盘点位，右轴为市盈率倍数。历史缺月断线。周度远期一致预期与每日预测分别绘制。最新数据日期 ${asOf}。</desc>
<style>text{font-family:system-ui,"PingFang SC","Microsoft YaHei",sans-serif;fill:#263c53} .heading{font-weight:700;font-size:23px}.legend{font-size:15px}.tick{font-size:13px;fill:#526579}.unit,.detail{font-size:14px;fill:#4b6175}.credit{font-size:12px;fill:#3f5870}a text{text-decoration:underline}@media(max-width:560px){.heading{font-size:26px}.legend{font-size:19px}.tick{font-size:18px}.unit,.detail{font-size:17px}.minor{display:none}.credit{font-size:14px}}</style>
<rect width="780" height="456" fill="white"/>
<text x="24" y="32" class="heading">${name} · 指数与估值</text><text x="755" y="32" text-anchor="end" class="detail">归档图 · 截至 ${asOf}</text>
${legend(26, 65, ink.price, '指数月度收盘')}${legend(397, 65, ink.trailing, trailingLabel)}
${legend(26, 92, ink.forward, '远期 PE · 周度一致预期')}${legend(397, 92, ink.model, '远期 PE · 每日估算', true)}
<text x="${bounds.left}" y="120" class="unit">指数点位</text><text x="${bounds.right}" y="120" text-anchor="end" class="unit">PE（倍）</text>
${grid}${years.join('')}
${drawSeries(data[0], x, v => y(v, leftMax), ink.price, false)}
${drawSeries(data[1], x, v => y(v, rightMax), ink.trailing, false)}
${drawSeries(data[2], x, v => y(v, rightMax), ink.forward, false)}
${drawSeries(data[3], x, v => y(v, rightMax), ink.model, true)}
<text x="24" y="397" class="detail">按月展示，缺月断线。两种远期 PE 分别计算。</text>
<text x="24" y="423" class="credit">远期 PE · History of Market (historyofmarket.com)</text>
<text x="24" y="445" class="credit">滚动 PE · ${escape(trailingSource.name)}</text>
<text x="755" text-anchor="end" y="445" class="credit">指数 · ${escape(symbol === 'SPX' ? 'Yahoo Finance' : 'FRED / Nasdaq')}</text>
<a href="${escape(panelUrl)}" target="_blank" rel="noopener" aria-label="History of Market"><rect x="20" y="406" width="410" height="21" fill="transparent"/></a>
<a href="${escape(trailingSource.url)}" target="_blank" rel="noopener" aria-label="${escape(trailingSource.name)}"><rect x="20" y="430" width="460" height="20" fill="transparent"/></a>
<a href="${escape(instrument.sources[0].url)}" target="_blank" rel="noopener" aria-label="指数来源"><rect x="580" y="430" width="180" height="20" fill="transparent"/></a>
</svg>`;
}

const priceArchive = await readArchive('volatility.json');
const charts = await Promise.all(instruments.map(async definition => ({
  symbol: definition.symbol, svg: await render(definition, priceArchive),
})));
for (const { symbol, svg } of charts) {
  const target = new URL(`valuation-chart-${symbol}.svg`, dataRoot);
  const temporary = new URL(`${target.href}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, svg);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`Rendered ${target.pathname.split('/').at(-1)}`);
}
