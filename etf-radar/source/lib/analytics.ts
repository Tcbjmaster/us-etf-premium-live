/**
 * ETF premium analytics. Premiums are percentage values; differences are
 * percentage points. Historical observations must pair a closing price with
 * the NAV for the same valuation date (not the date on which it was published).
 */
export type Market = "nasdaq" | "sp500";
export type Fund = { code: string; name: string; market: Market; color: string };

export const FUNDS: Fund[] = [
  { code: "513100", name: "国泰纳指 ETF", market: "nasdaq", color: "#3576f6" },
  { code: "513300", name: "华夏纳指 ETF", market: "nasdaq", color: "#16a58b" },
  { code: "159941", name: "广发纳指 ETF", market: "nasdaq", color: "#e9a146" },
  { code: "159632", name: "华安纳指 ETF", market: "nasdaq", color: "#9774df" },
  { code: "159660", name: "汇添富纳指 ETF", market: "nasdaq", color: "#e1758b" },
  { code: "513110", name: "华泰柏瑞纳指 ETF", market: "nasdaq", color: "#43a8c2" },
  { code: "159659", name: "招商纳指 ETF", market: "nasdaq", color: "#a18b51" },
  { code: "513390", name: "博时纳指 ETF", market: "nasdaq", color: "#71869b" },
  { code: "159501", name: "嘉实纳指 ETF", market: "nasdaq", color: "#bd6b37" },
  { code: "159513", name: "大成纳指 ETF", market: "nasdaq", color: "#9e63b0" },
  { code: "159696", name: "易方达纳指 ETF", market: "nasdaq", color: "#4d8c66" },
  { code: "513870", name: "富国纳指 ETF", market: "nasdaq", color: "#a95e68" },
  { code: "513500", name: "博时标普 500 ETF", market: "sp500", color: "#3576f6" },
  { code: "513650", name: "南方标普 500 ETF", market: "sp500", color: "#16a58b" },
  { code: "159612", name: "国泰标普 500 ETF", market: "sp500", color: "#e9a146" },
  { code: "159655", name: "华夏标普 500 ETF", market: "sp500", color: "#9774df" },
];

export type Observation = {
  date: string;
  code: string;
  price: number;
  nav: number;
  /** NAV valuation date; omitted means the caller asserts it equals date. */
  navDate?: string;
};
export type AnalyzedPoint = Observation & {
  premium: number;
  relative: number | null;
  structural: number | null;
  elastic: number | null;
  median: number | null;
};

const WINDOW = 100;
const knownCodes = new Set(FUNDS.map((fund) => fund.code));

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function validAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Median of finite values, or null when no finite values are available. */
export function median(values: number[]): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Empirical percentile rank in [0, 100], using midranks for ties.
 * Example: [1, 2, 3] at 2 -> 50; an all-equal sample -> 50.
 * This describes only the provided sample, not a promised three-year history.
 */
export function percentile(values: number[], current: number): number | null {
  if (!Number.isFinite(current)) return null;
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return null;
  let less = 0;
  let equal = 0;
  for (const value of finite) {
    if (value < current) less++;
    else if (value === current) equal++;
  }
  return ((less + equal * 0.5) / finite.length) * 100;
}

/**
 * Invalid, unknown, mismatched-NAV and duplicate rows are excluded. The first
 * valid row for a (date, code) pair wins. At least two same-index observations
 * on a date are required for relative comparisons. The structural median uses
 * the current and previous 99 available relative observations for that fund.
 */
export function analyzeRows(rows: Observation[], funds: Fund[] = FUNDS): AnalyzedPoint[] {
  const fundByCode = new Map(funds.map((fund) => [fund.code, fund]));
  const seen = new Set<string>();
  const result: AnalyzedPoint[] = [];
  const cohorts = new Map<string, AnalyzedPoint[]>();
  for (const row of rows) {
    const fund = fundByCode.get(row.code);
    if (!fund || !validDate(row.date) || !validAmount(row.price) || !validAmount(row.nav)) continue;
    if (row.navDate !== undefined && row.navDate !== row.date) continue;
    const key = `${row.date}|${row.code}`;
    if (seen.has(key)) continue;
    const premium = (row.price / row.nav - 1) * 100;
    if (!Number.isFinite(premium)) continue;
    seen.add(key);
    const point: AnalyzedPoint = {
      ...row,
      premium,
      median: null,
      relative: null,
      structural: null,
      elastic: null,
    };
    result.push(point);
    const cohortKey = `${fund.market}|${row.date}`;
    const cohort = cohorts.get(cohortKey) ?? [];
    cohort.push(point);
    cohorts.set(cohortKey, cohort);
  }
  for (const cohort of cohorts.values()) {
    if (cohort.length < 2) continue;
    const baseline = median(cohort.map((point) => point.premium))!;
    for (const point of cohort) {
      point.median = baseline;
      point.relative = point.premium - baseline;
    }
  }
  result.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  const windows = new Map<string, number[]>();
  for (const point of result) {
    if (point.relative === null) continue;
    const values = windows.get(point.code) ?? [];
    values.push(point.relative);
    if (values.length > WINDOW) values.shift();
    windows.set(point.code, values);
    if (values.length === WINDOW) {
      point.structural = median(values);
      point.elastic = point.relative - point.structural!;
    }
  }
  return result;
}

/**
 * Reproducible synthetic data for interface exploration ONLY. Weekdays are
 * synthetic observations, not a Chinese exchange trading calendar. No point
 * in this data set is a real market quote, historical NAV, or backtest result.
 */
export function demoRows(): Observation[] {
  let seed = 713625;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const dates: string[] = [];
  const day = new Date("2026-11-27T12:00:00.000Z");
  while (dates.length < 800) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() - 1);
  }
  dates.reverse();
  const offsets = [1.22, -0.38, 0.54, -0.84, -0.13, 0.22, -0.61, 0.75, 0.82, -0.22, 0.26, -0.58];
  const navBases = [1.83, 2.17, 1.44, 1.62, 1.35, 1.29, 1.58, 1.17, 1.96, 1.18, 1.42, 1.26];
  const residuals = FUNDS.map(() => 0);
  const rows: Observation[] = [];
  let commonNoise = 0;
  for (let i = 0; i < dates.length; i++) {
    const progress = i / (dates.length - 1);
    commonNoise = commonNoise * 0.83 + (random() - 0.5) * 0.19;
    for (let j = 0; j < FUNDS.length; j++) {
      const fund = FUNDS[j];
      const marketScale = fund.market === "nasdaq" ? 1 : 0.58;
      const baseline =
        marketScale * (2.6 + 1.3 * Math.sin(i / 75) + 0.65 * Math.sin(i / 23) + commonNoise + 1.2 * progress);
      residuals[j] = residuals[j] * 0.89 + (random() - 0.5) * 0.1;
      const relative = offsets[j % offsets.length] + 0.36 * Math.sin(i / 34 + j * 0.8) + residuals[j];
      const premium = baseline + relative;
      const indexGrowth = Math.exp(progress * 0.23 * marketScale + 0.06 * Math.sin(i / 48));
      const nav = Math.round(navBases[j % navBases.length] * indexGrowth * (1 + 0.003 * Math.sin(i / 14 + j)) * 10000) / 10000;
      const price = Math.round(nav * (1 + premium / 100) * 10000) / 10000;
      rows.push({ date: dates[i], code: fund.code, price, nav, navDate: dates[i] });
    }
  }
  return rows;
}

type CsvRecord = { cells: string[]; line: number };
function readCsv(text: string): { records: CsvRecord[]; error?: string } {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  let endedQuote = false;
  let line = 1;
  let recordLine = 1;
  const finishField = () => {
    cells.push(field);
    field = "";
    endedQuote = false;
  };
  const finishRecord = () => {
    finishField();
    if (cells.some((cell) => cell.trim() !== "")) records.push({ cells, line: recordLine });
    cells = [];
    recordLine = line + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          endedQuote = true;
        }
      } else {
        field += character;
        if (character === "\n") line++;
      }
      continue;
    }
    if (character === ",") finishField();
    else if (character === "\n" || character === "\r") {
      finishRecord();
      if (character === "\r" && text[i + 1] === "\n") i++;
      line++;
      recordLine = line;
    } else if (character === '"') {
      if (field.trim() !== "" || endedQuote) return { records: [], error: `第 ${line} 行：双引号位置不符合 CSV 格式。` };
      field = "";
      quoted = true;
    } else if (endedQuote) {
      if (character.trim() !== "") return { records: [], error: `第 ${line} 行：结束引号后有多余字符。` };
    } else field += character;
  }
  if (quoted) return { records: [], error: `第 ${recordLine} 行：CSV 引号未闭合。` };
  if (field !== "" || cells.length > 0) finishRecord();
  return { records };
}

/**
 * Import aligned historical observations. The returned rows contain only
 * valid entries; callers should present errors before accepting a partial file.
 * Optional navDate/nav_date denotes valuation date, never publication date.
 */
export function parseCsv(text: string): { rows: Observation[]; errors: string[] } {
  if (text.length > 8_000_000) return { rows: [], errors: ["CSV 文件过大，请限制在 8 MB 以内。"] };
  const { records, error } = readCsv(text.replace(/^\uFEFF/, ""));
  if (error) return { rows: [], errors: [error] };
  if (!records.length) return { rows: [], errors: ["CSV 文件为空。"] };
  const headers = records[0].cells.map((value) => value.trim().toLowerCase());
  const required = ["date", "code", "price", "nav"];
  const missing = required.filter((key) => !headers.includes(key));
  if (missing.length) return { rows: [], errors: [`缺少必需列：${missing.join(", ")}。`] };
  if (new Set(headers).size !== headers.length) return { rows: [], errors: ["表头存在重复列名，请每列只保留一次。"] };
  if (records.length > 200_001) return { rows: [], errors: ["CSV 最多支持 200,000 条观测记录。"] };
  const indices = Object.fromEntries(headers.map((header, index) => [header, index]));
  const rows: Observation[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const navDateIndex = headers.indexOf("navdate") >= 0 ? headers.indexOf("navdate") : headers.indexOf("nav_date");
  for (const record of records.slice(1)) {
    const fail = (message: string) => { errors.push(`第 ${record.line} 行：${message}`); };
    if (record.cells.length !== headers.length) {
      fail(`列数与表头不一致（应有 ${headers.length} 列，实际 ${record.cells.length} 列）。`);
      continue;
    }
    const value = (key: string) => record.cells[indices[key]]?.trim() ?? "";
    const date = value("date");
    const code = value("code");
    const price = Number(value("price"));
    const nav = Number(value("nav"));
    const navDate = navDateIndex >= 0 ? record.cells[navDateIndex].trim() : date;
    if (!validDate(date)) { fail("date 必须是有效的 YYYY-MM-DD 日期。"); continue; }
    if (!knownCodes.has(code)) { fail(`不支持基金代码 ${code || "（空）"}，请使用监控列表内的六位代码。`); continue; }
    if (!validAmount(price) || !validAmount(nav)) { fail("price 与 nav 必须为大于 0 的有限数字。"); continue; }
    if (!validDate(navDate) || navDate !== date) { fail("净值日期 navDate 必须与价格日期 date 相同；不能用披露日替代估值日。"); continue; }
    const key = `${date}|${code}`;
    if (seen.has(key)) { fail(`${date} 的 ${code} 记录重复。`); continue; }
    seen.add(key);
    rows.push({ date, code, price, nav, navDate });
  }
  if (!rows.length && !errors.length) errors.push("CSV 只有表头，没有观测记录。");
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  return { rows, errors };
}

/** UTF-8 BOM allows common spreadsheet software to recognize Chinese text. */
export function toCsv(rows: Observation[]): string {
  const quote = (value: string | number) => {
    const string = String(value);
    return /[",\r\n]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string;
  };
  return "\uFEFFdate,code,price,nav,navDate\r\n" + rows
    .map((row) => [row.date, row.code, row.price, row.nav, row.navDate ?? row.date].map(quote).join(","))
    .join("\r\n");
}
