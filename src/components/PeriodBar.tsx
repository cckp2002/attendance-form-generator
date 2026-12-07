import { monthBounds, periodRange, type Period } from '../lib/period';

const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

export function PeriodBar({ period, onChange, count, total }: { period: Period; onChange: (p: Period) => void; count: number; total: number }) {
  const setMonth = (month: string) => {
    const [from, to] = monthBounds(month);
    onChange({ mode: 'month', month, from, to });
  };
  const setMode = (mode: Period['mode']) => {
    if (mode === 'range') {
      const [from, to] = periodRange(period.mode === 'all' ? { ...period, mode: 'month' } : period);
      onChange({ ...period, mode, from, to });
    } else onChange({ ...period, mode });
  };
  return (
    <div className="card" aria-label="출력 기간 설정">
      <div className="row">
        <b style={{ color: 'var(--navy)' }}>출력 기간</b>
        {([['month', '월 단위'], ['range', '직접 지정'], ['all', '전체']] as const).map(([m, label]) => (
          <button key={m} className={`btn sm${period.mode === m ? ' navy' : ''}`} aria-pressed={period.mode === m} onClick={() => setMode(m)}>{label}</button>
        ))}
        {period.mode === 'month' && (
          <>
            <button className="btn sm" onClick={() => setMonth(shiftMonth(period.month, -1))} aria-label="이전 달">◀</button>
            <input type="month" value={period.month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="출력할 달" />
            <button className="btn sm" onClick={() => setMonth(shiftMonth(period.month, 1))} aria-label="다음 달">▶</button>
          </>
        )}
        {period.mode === 'range' && (
          <>
            <input type="date" value={period.from} onChange={(e) => e.target.value && onChange({ ...period, from: e.target.value })} aria-label="출력 기간 시작일" />
            ~
            <input type="date" value={period.to} onChange={(e) => e.target.value && onChange({ ...period, to: e.target.value })} aria-label="출력 기간 종료일" />
          </>
        )}
        <span style={{ flex: 1 }} />
        <span>이 기간의 확인서 <b>{count}건</b> <span className="muted small">/ 전체 {total}건</span></span>
      </div>
      <div className="muted small" style={{ marginTop: 6 }}>
        기간 안의 날짜만 서류에 담아 표시·출력합니다. 이어진 출결이 기간 경계에 걸리면 그 날짜에서 끊습니다. 월을 걸친 연속 출결은 달별로 서류가 나뉩니다. (예: 10/30~11/2 결석 → 10월분 1장, 11월분 1장)
      </div>
    </div>
  );
}
