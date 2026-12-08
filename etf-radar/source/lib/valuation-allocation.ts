// @ts-expect-error Node's native type-stripping test runner needs the source extension.
import { monthlyObservations, priorValuationWindow, valuationQuoteDay } from './valuation-analytics.ts';
import type { ValuationWindow } from './valuation-analytics';
import type { IndexValuation, PeObservation } from './valuation-types';

export type AllocationDecision = {
  status: 'add' | 'watch' | 'pause' | 'insufficient';
  title: string;
  explanation: string;
  minTenths: number | null;
  maxTenths: number | null;
  asOf: string;
  trailing: PeObservation | null;
  trailingReference: PeObservation | null;
  forward: PeObservation | null;
  longWindow: ValuationWindow;
  shortWindow: ValuationWindow;
  cautions: string[];
};

const freshTtmDays = 45;
const maxTtmDays = 100;
const freshDailyDays = 14;
const longMinMonths = 60;
const shortMinMonths = 27;

export const allocationMethod: readonly string[] = [
  '按该指数滚动市盈率的同口径历史计算。长期取近30年可用数据，至少要有60个历史月；近期取近3年，至少要有27个历史月。季度序列取等效期数，样本还须满足页面的连续性标准。',
  '先看高位。长期或近期达到第90百分位，本轮暂缓加仓。其余情况下，长期低于第25百分位且近期低于第50百分位，分批投入2–3成；长期在第25至第75百分位之间（含25、不含75）且近期低于第50百分位，投入1–2成。其他组合为0–1成。',
  '滚动PE距今46–100天时，需要14天内的独立滚动PE读数作时效参考，本轮上限降到1成。滚动PE超过100天、上述参考缺失或历史样本不足时，暂不给出比例。日度远期PE超过14天或缺失时，上限也降到1成。',
  '远期PE只与其自身盈利预测口径比较。14天内有读数且此前3年有至少27个可比月时，第75至第90百分位（含75、不含90）将区间收紧为0–1成，达到第90百分位则暂缓。跨口径远期百分位仅供观察。',
  '成数是分批计划的示例规则。每轮均以事先为该指数预留的加仓预算为基数，同一轮只执行一次。区间和阈值属于主观设定，尚未验证为最优仓位。',
];

function ageDays(date: string, asOf: string) {
  return (Date.parse(asOf + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86_400_000;
}

type Stance = Pick<AllocationDecision, 'title' | 'explanation'> & {
  status: 'add' | 'watch' | 'pause';
  minTenths: number;
  maxTenths: number;
};

function trailingStance(longRank: number, shortRank: number): Stance {
  if (Math.max(longRank, shortRank) >= 90) return {
    status: 'pause', title: '暂缓加仓', explanation: '滚动市盈率至少有一个观察窗口处在历史最高的一成，当前估值留出的余地较小。', minTenths: 0, maxTenths: 0,
  };
  if (longRank < 25 && shortRank < 50) return {
    status: 'add', title: '可以分批加仓', explanation: '滚动市盈率处在长期样本最低的四分之一，也低于近3年中位数，两段历史都支持分批投入。', minTenths: 2, maxTenths: 3,
  };
  if (longRank < 75 && shortRank < 50) return {
    status: 'add', title: '可以小额加仓', explanation: '滚动市盈率低于近3年中位数，在长期样本中处于中间区域。估值支持先投一小部分。', minTenths: 1, maxTenths: 2,
  };
  return {
    status: 'watch', title: '优先观望', explanation: '滚动市盈率在长期或近期窗口偏高，或两个窗口给出的信号分化。本轮可以保留加仓预算。', minTenths: 0, maxTenths: 1,
  };
}

/** Evaluate both fixed horizons against the decision date, regardless of the chart filters. */
export function evaluateValuationAllocation(record: IndexValuation, asOf: string): AllocationDecision {
  const day = valuationQuoteDay(asOf);
  const trailingRows = monthlyObservations(record.trailing.history, day ?? '');
  const forwardRows = monthlyObservations(record.forward.history, day ?? '');
  const trailing = trailingRows.at(-1) ?? null;
  const forward = forwardRows.at(-1) ?? null;
  const referenceHistory = [...(record.dailyTrailing?.history ?? [])];
  if (record.trailing.reference) referenceHistory.unshift(record.trailing.reference);
  const trailingReference = monthlyObservations(referenceHistory, day ?? '').at(-1) ?? null;
  const cadence = record.trailing.frequency === 'quarterly' ? 3 : 1;
  const window = (years: 3 | 30) => priorValuationWindow(trailingRows, trailing ?? undefined, years, record.trailing.comparison, cadence);
  const longWindow = window(30), shortWindow = window(3);
  const cautions: string[] = [];
  if (record.stale) cautions.push('本轮部分来源未更新，请核对各项实际观测日期。');
  const evidence = { asOf: day ?? '', trailing, trailingReference, forward, longWindow, shortWindow, cautions };
  const unavailable = (explanation: string): AllocationDecision => ({
    ...evidence, status: 'insufficient', title: '等待可比估值数据', explanation, minTenths: null, maxTenths: null,
  });
  if (!day || !trailing) return unavailable('缺少截至评估日的有效滚动市盈率。');
  const ttmAge = ageDays(trailing.date, day);
  if (ttmAge > maxTtmDays) return unavailable('同口径的滚动市盈率距评估日已超过100天，等待新的可比观测。');
  if (longWindow.percentile === null || shortWindow.percentile === null ||
      longWindow.count < Math.ceil(longMinMonths / cadence) || shortWindow.count < Math.ceil(shortMinMonths / cadence)) {
    return unavailable('长期或近3年的可比样本不足，当前估值无法定位到足够长的历史。');
  }
  if (ttmAge > freshTtmDays && (!trailingReference || ageDays(trailingReference.date, day) > freshDailyDays)) {
    return unavailable('滚动估值已超过45天，也缺少最近14天的独立滚动PE读数。');
  }

  const stance = trailingStance(longWindow.percentile, shortWindow.percentile);
  let ceiling = 3;
  if (ttmAge > freshTtmDays) {
    ceiling = 1;
    cautions.push('同口径滚动PE距评估日已有' + ttmAge + '天。较新的滚动PE使用独立口径，历史分位仍按原观测计算，本轮上限为1成。');
  }
  if (!forward || ageDays(forward.date, day) > freshDailyDays) {
    ceiling = 1;
    cautions.push('最近14天缺少可核验的日度远期PE，当前上限为1成。');
  } else {
    const forwardCadence = record.forward.frequency === 'quarterly' ? 3 : 1;
    const forwardWindow = priorValuationWindow(forwardRows, forward, 3, record.forward.comparison, forwardCadence);
    if (forwardWindow.percentile === null || forwardWindow.count < Math.ceil(shortMinMonths / forwardCadence)) {
      cautions.push('最新远期PE的同口径历史尚不足以确认3年分位，本轮以滚动PE定档。');
    } else if (forwardWindow.percentile >= 75) {
      cautions.push('最新远期PE在自身近3年可比样本中处于第' + forwardWindow.percentile.toFixed(1) + '百分位。');
      if (stance.status !== 'pause') {
        const pause = forwardWindow.percentile >= 90;
        return { ...evidence, status: pause ? 'pause' : 'watch', title: pause ? '暂缓加仓' : '优先观望',
          explanation: '盈利预测口径一致的远期估值处于近3年高位，本轮按更审慎的档位执行。', minTenths: 0, maxTenths: pause ? 0 : 1 };
      }
    }
  }
  return { ...evidence, ...stance, minTenths: Math.min(stance.minTenths, ceiling), maxTenths: Math.min(stance.maxTenths, ceiling) };
}
