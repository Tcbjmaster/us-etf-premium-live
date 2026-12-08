import assert from "node:assert/strict";
import test from "node:test";
// Native Node type stripping is used to run these tests without dependencies.
// @ts-expect-error TypeScript disallows .ts extension in ordinary build imports.
import { FUNDS, analyzeRows, demoRows, median, parseCsv, percentile, toCsv } from "../lib/analytics.ts";
import type { Observation } from "../lib/analytics";

const near = (actual: number | null, expected: number) => {
  assert.notEqual(actual, null);
  assert.ok(Math.abs(actual! - expected) < 1e-9, `${actual} != ${expected}`);
};

test("premium and same-index median are calculated in percentage points", () => {
  const result = analyzeRows([
    { date: "2026-11-27", code: "513100", price: 1.1, nav: 1 },
    { date: "2026-11-27", code: "513300", price: 1.04, nav: 1 },
    { date: "2026-11-27", code: "513500", price: 1.5, nav: 1 },
  ]);
  const first = result.find((row) => row.code === "513100")!;
  near(first.premium, 10);
  near(first.median, 7);
  near(first.relative, 3);
  assert.equal(result.find((row) => row.code === "513500")!.relative, null);
});

test("100-observation window includes current row and expires the oldest", () => {
  const rows: Observation[] = [];
  for (let i = 0; i < 101; i++) {
    const date = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
    rows.push({ date, code: "513100", price: 1 + (i + 1) / 100, nav: 1 });
    rows.push({ date, code: "513300", price: 1, nav: 1 });
  }
  const points = analyzeRows(rows).filter((row) => row.code === "513100");
  assert.equal(points[98].structural, null);
  near(points[99].structural, 25.25);
  near(points[100].structural, 25.75);
  near(points[100].elastic, 24.75);
});

test("mismatched NAV dates, invalid values and duplicate observations cannot contaminate analytics", () => {
  const result = analyzeRows([
    { date: "2026-11-27", navDate: "2026-11-26", code: "513100", price: 1.1, nav: 1 },
    { date: "2026-02-30", code: "513100", price: 1.1, nav: 1 },
    { date: "2026-11-27", code: "513100", price: 1.1, nav: 0 },
    { date: "2026-11-27", code: "513100", price: Infinity, nav: 1 },
    { date: "2026-11-27", code: "513100", price: 1.1, nav: 1 },
    { date: "2026-11-27", code: "513100", price: 1.8, nav: 1 },
  ]);
  assert.equal(result.length, 1);
  near(result[0].premium, 10);
  assert.equal(result[0].relative, null);
});

test("CSV round trip supports BOM, quoted cells and explicit NAV valuation dates", () => {
  const parsed = parseCsv('\uFEFF"date","code","price","nav","navDate"\r\n"2026-11-27","513100","1.1","1","2026-11-27"\r\n');
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.rows.length, 1);
  assert.deepEqual(parseCsv(toCsv(parsed.rows)), parsed);
});

test("CSV reports impossible dates, unsupported codes, duplicate rows and wrong-date NAV", () => {
  const parsed = parseCsv("date,code,price,nav,navDate\n2026-11-27,513100,1.1,1,2026-11-27\n2026-02-30,513100,1.1,1,2026-02-30\n2026-11-27,999999,1.1,1,2026-11-27\n2026-11-27,513100,1.1,1,2026-11-27\n2026-11-26,513300,1.1,1,2026-11-25");
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.errors.length, 4);
  assert.ok(parsed.errors.some((error) => error.includes("重复")));
  assert.ok(parsed.errors.some((error) => error.includes("净值日期")));
  assert.ok(parseCsv('date,code,price,nav\n"2026-11-27,513100,1.1,1').errors[0].includes("未闭合"));
});

test("sample percentile uses midranks and ignores nonfinite inputs", () => {
  near(percentile([1, 2, 3], 2), 50);
  near(percentile([2, 2, 2], 2), 50);
  near(percentile([1, 2, NaN], 3), 100);
  assert.equal(percentile([], 1), null);
  near(median([1, 5, 2, 8, NaN]), 3.5);
});

test("demo is deterministic, aligned, complete and has full structural history", () => {
  const rows = demoRows();
  assert.equal(rows.length, 800 * FUNDS.length);
  assert.equal(rows.at(-1)!.date, "2026-11-27");
  assert.deepEqual(rows.slice(-FUNDS.length), demoRows().slice(-FUNDS.length));
  assert.ok(rows.every((row) => row.navDate === row.date && row.nav > 0 && row.price > 0));
  const analyzed = analyzeRows(rows);
  assert.equal(analyzed.length, rows.length);
  assert.ok(analyzed.slice(-FUNDS.length).every((row) => row.structural !== null));
});


test("structural baseline is a median, so one extreme observation does not shift the normal level", () => {
  const rows: Observation[] = [];
  for (let index = 0; index < 100; index++) {
    const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
    rows.push({ date, code: "513100", price: index === 99 ? 1.8 : 1.04, nav: 1 });
    rows.push({ date, code: "513300", price: 1, nav: 1 });
  }
  const last = analyzeRows(rows).filter(row => row.code === "513100").at(-1)!;
  near(last.structural, 2);
  near(last.elastic, 38);
});
