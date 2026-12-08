"use client";

import { useId, useState } from 'react';
import { allocationMethod, type AllocationDecision } from '@/lib/valuation-allocation';
import type { ValuationWindow } from '@/lib/valuation-analytics';
import type { PeObservation, ValuationSymbol } from '@/lib/valuation-types';
import styles from './valuation-allocation.module.css';

const indexNames = { SPX: '标普500', NDX: '纳斯达克100' };
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

function rangeLabel(low: number, high: number, unit: string) {
  const from = numberFormat.format(low), to = numberFormat.format(high);
  return from === to ? from + unit : from + '–' + to + unit;
}

function reading(value: string) {
  if (!value.trim()) return null;
  return Number(value);
}

function BudgetCalculator({ name, low, high }: { name: string; low: number; high: number }) {
  const [reserve, setReserve] = useState('');
  const [total, setTotal] = useState('');
  const [holding, setHolding] = useState('');
  const [limit, setLimit] = useState('');
  const budget = reading(reserve), assets = reading(total), held = reading(holding), maxPct = reading(limit);
  const moneyFields = [budget, assets, held];
  let issue = '';
  if (moneyFields.some(value => value !== null && (!Number.isFinite(value) || value < 0))) issue = '金额须为零或正数。';
  else if (assets === 0) issue = '总可投资资产须大于零。';
  else if (maxPct !== null && (!Number.isFinite(maxPct) || maxPct < 0 || maxPct > 100)) issue = '目标上限可填 0% 至 100%。';
  else if (assets !== null && held !== null && held > assets) issue = '该指数持仓市值超过了总可投资资产，请核对金额。';
  else if (assets !== null && budget !== null && budget > assets - (held ?? 0)) issue = '预留现金与已有持仓之和超过总可投资资产，请核对金额。';
  else if (maxPct !== null && (assets === null || held === null)) issue = '请补充总资产和已有持仓，以便按目标上限测算。';

  const remainingTarget = assets !== null && held !== null && maxPct !== null ? Math.max(0, assets * maxPct / 100 - held) : null;
  const addLow = budget === null ? 0 : Math.min(budget * (low / 10), remainingTarget ?? Infinity);
  const addHigh = budget === null ? 0 : Math.min(budget * (high / 10), remainingTarget ?? Infinity);
  return <details className={styles.detail}>
    <summary>换算我的加仓金额和总仓位</summary>
    <p className={styles.helper}>把已留给{name}、尚未投入的现金填入第一项。填入总资产和已有持仓，可同时看到加仓后的指数仓位。</p>
    <div className={styles.inputs}>
      <label>该指数预留现金（元）<input type="number" inputMode="decimal" min="0" step="any" value={reserve} onChange={event => setReserve(event.target.value)} placeholder="输入金额" /></label>
      <label>总可投资资产（元，含现金）<input type="number" inputMode="decimal" min="0" step="any" value={total} onChange={event => setTotal(event.target.value)} placeholder="选填" /></label>
      <label>该指数已有持仓（元）<input type="number" inputMode="decimal" min="0" step="any" value={holding} onChange={event => setHolding(event.target.value)} placeholder="空仓填 0" /></label>
      <label>该指数目标仓位上限（%）<input type="number" inputMode="decimal" min="0" max="100" step="any" value={limit} onChange={event => setLimit(event.target.value)} placeholder="选填" /></label>
    </div>
    <div className={styles.calculation} aria-live="polite" aria-atomic="true">
      {issue ? <p className={styles.issue}>{issue}</p> : budget !== null && <>
        {remainingTarget !== null && budget !== null && remainingTarget < budget * (high / 10) && <p>本次金额受目标仓位上限约束，剩余可投入额度为 {numberFormat.format(remainingTarget)} 元。</p>}
        <p>本次参考加仓金额 <strong>{rangeLabel(addLow, addHigh, ' 元')}</strong></p>
        {assets !== null && assets > 0 && held !== null && <p>加仓后，{name}占总可投资资产 <strong>{rangeLabel((held + addLow) / assets * 100, (held + addHigh) / assets * 100, '%')}</strong></p>}
      </>}
    </div>
  </details>;
}

function PeReading({ label, point }: { label: string; point: PeObservation | null }) {
  if (!point) return null;
  return <div><dt>{label}</dt><dd><strong>{point.value.toFixed(2)}</strong> 倍 <time dateTime={point.date}>{point.date}</time></dd></div>;
}

function RankRow({ label, window }: { label: string; window: ValuationWindow }) {
  const { count, first, last, percentile } = window;
  return <div>
    <dt>{label}</dt><dd>{percentile === null ? '样本不足' : <strong>{percentile.toFixed(1)}%</strong>}</dd>
    {count > 0 && first && last && <small>{first.slice(0, 7)} 至 {last.slice(0, 7)} · {count} 个观测</small>}
  </div>;
}

export default function ValuationAllocation({ decision, symbol, archiveReference = false }: { decision: AllocationDecision; symbol: ValuationSymbol; archiveReference?: boolean }) {
  const heading = useId();
  const { minTenths: low, maxTenths: high } = decision;
  const name = indexNames[symbol];
  return <section className={styles.card} aria-labelledby={heading} data-status={decision.status}>
    {archiveReference && <p className={styles.helper}><strong>归档日期 {decision.asOf} 的规则参考。</strong>以下结论使用已发布的历史观测，不代表今天的加仓判断；各项 PE 的原始日期见下方。</p>}
    <div className={styles.intro}>
      <div>
        <h4 id={heading}>{name} · {archiveReference ? '归档估值参考' : '估值与加仓'}</h4>
        <p className={styles.verdict}>{decision.title}</p>
        <p className={styles.reason}>{decision.explanation}</p>
      </div>
      <div className={styles.portion}>
        <span>{archiveReference ? '对应日期的预留预算示例' : '本次占该指数预留预算'}</span>
        <strong>{low !== null && high !== null ? rangeLabel(low, high, ' 成') : '待评估'}</strong>
      </div>
    </div>
    {low !== null && high !== null && <p className={styles.plan}>适用于已有长期投资计划的估值分批示例。每轮只用一次，两只指数各用各的预算。已达到自己的仓位上限时，本次投入为 0。</p>}
    <dl className={styles.readings}>
      <PeReading label="参与分位计算的滚动 PE" point={decision.trailing} />
      <PeReading label="独立来源最新滚动 PE" point={decision.trailingReference} />
      <PeReading label="日度远期 PE 估算" point={decision.forward} />
    </dl>
    <dl className={styles.ranks}>
      <RankRow label="滚动 PE 长期分位（月度样本）" window={decision.longWindow} />
      <RankRow label="滚动 PE 近3年分位（月度样本）" window={decision.shortWindow} />
    </dl>
    {decision.cautions.length > 0 && <ul className={styles.notes}>{decision.cautions.map(note => <li key={note}>{note}</li>)}</ul>}
    <p className={styles.fund}>买境内跨境 ETF 时，如场内价格明显高于参考净值，可暂缓该笔加仓。<a href="#overview">查看 ETF 溢价</a></p>
    {low !== null && high !== null && <BudgetCalculator key={symbol} name={name} low={low} high={high} />}
    <details className={styles.detail}>
      <summary>加仓规则与计算口径</summary>
      <ul className={styles.methods}>{allocationMethod.map(method => <li key={method}>{method}</li>)}</ul>
      <p className={styles.helper}>结论评估截至 <time dateTime={decision.asOf}>{decision.asOf}</time>，各项 PE 的实际观测日期见上方。</p>
    </details>
  </section>;
}
