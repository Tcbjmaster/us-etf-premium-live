'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, RefreshCw } from 'lucide-react';
import { dataFetch } from '@/lib/data-client';
import { collectorState, DATA_UPDATED_EVENT, sourceDateLabel, statusTime, validUpdateStatus, type UpdateStatus } from '@/lib/update-status';
import styles from './update-status.module.css';

const outcomeText = { ok: '已取得有效数据', partial: '部分来源失败', failed: '采集未成功，保留旧值' };
const stateText = { unknown: '采集时间待核对', delayed: '采集已延后', failed: '本轮采集未成功', partial: '部分来源未更新', collected: '已完成定时采集' };

export default function DataUpdateStatus() {
  const [record, setRecord] = useState<UpdateStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  const lastRevision = useRef<string | undefined>(undefined);
  const pending = useRef(false);
  const check = useCallback(async () => {
    if (pending.current) return;
    pending.current = true; setLoading(true); setNow(Date.now());
    try {
      const response = await dataFetch('/data/update-status.json', { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error('状态暂不可用');
      const next: unknown = await response.json();
      if (!validUpdateStatus(next)) throw new Error('状态格式无效');
      const changed = lastRevision.current && lastRevision.current !== next.lastFinishedAt;
      lastRevision.current = next.lastFinishedAt;
      setRecord(next); setFailed(false);
      if (changed) window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
    } catch { setFailed(true); }
    finally { pending.current = false; setLoading(false); }
  }, []);
  useEffect(() => {
    void check();
    const visibleCheck = () => { if (!document.hidden) void check(); };
    const interval = setInterval(visibleCheck, 60_000);
    document.addEventListener('visibilitychange', visibleCheck);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', visibleCheck); };
  }, [check]);
  const state = record ? collectorState(record, now) : 'unknown';
  const runUrl = record?.runUrl?.startsWith('https://github.com/Tcbjmaster/us-etf-premium-live/actions/runs/') ? record.runUrl : null;
  return <section className={styles.panel} aria-label="自动采集状态">
    <div className={styles.top}>
      <div className={styles.title}><Clock3 size={18} /><strong>数据更新</strong><span className={state === 'collected' ? styles.ok : styles.warning}>{record ? stateText[state] : loading ? '正在检查采集状态' : '尚未获取采集状态'}</span></div>
      <button type="button" onClick={() => void check()} disabled={loading}><RefreshCw size={14} />{loading ? '检查中' : '检查更新状态'}</button>
    </div>
    <p>{record ? `行情计划每 ${record.expectedQuoteIntervalMinutes} 分钟采集，历史与市盈率每日检查。任务排队、发布和上游数据均可能延迟。` : '等待读取自动采集记录；当前曲线仍按各自来源日期展示。'}页面可见时每 60 秒检查新发布数据。</p>
    {record && <div className={styles.times}><span>最近采集完成 <b>{statusTime(record.lastFinishedAt)}</b></span><span>最近有效采集 <b>{statusTime(record.lastSuccessAt)}</b></span><span>北京时间</span></div>}
    {failed && <p className={styles.warning} role="status">更新状态暂时读取失败，保留此前记录。此处不能确认后台正在正常运行。</p>}
    {record && <details className={styles.details}>
      <summary>查看各项数据的实际日期与采集结果</summary>
      <p>“采集完成”表示任务已运行，不表示行情日期已推进。休市、净值披露和市盈率来源频率不同，请以下列来源日期为准。</p>
      <div className={styles.grid}>{Object.entries(record.datasets).map(([id, item]) => <article key={id} className={styles.dataset}>
        <div className={styles.datasetHead}><strong>{item.label}</strong><span className={item.outcome === 'ok' ? styles.ok : styles.warning}>{outcomeText[item.outcome]}</span></div>
        <dl><div><dt>最近尝试</dt><dd>{statusTime(item.lastAttemptAt)}</dd></div><div><dt>最近成功取得数据</dt><dd>{statusTime(item.lastSuccessAt)}</dd></div><div><dt>该项最晚观测</dt><dd>{statusTime(item.latestObservationAt)}</dd></div></dl>
        <details><summary>各来源日期（{Object.keys(item.sourceDates).length} 项）</summary><dl>{Object.entries(item.sourceDates).map(([key, value]) => <div key={key}><dt>{sourceDateLabel(key)}</dt><dd>{statusTime(value)}</dd></div>)}</dl></details>
        {item.errors.length > 0 && <p className={styles.warning}>部分来源未返回有效数据，相关曲线保留已有记录与原始日期。</p>}
      </article>)}</div>
      {runUrl && <a className={styles.runLink} href={runUrl} target="_blank" rel="noreferrer">查看本次采集运行记录 ↗</a>}
    </details>}
  </section>;
}
