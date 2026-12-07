import { describe, expect, it } from 'vitest';
import { clipToPeriod, defaultPeriod, periodLabel, periodRange } from '../src/lib/period';
import type { Case } from '../src/lib/types';

const c = (...d: string[]) => ({ entries: d.map((dateISO) => ({ dateISO, periods: [] })), recordIds: d, merged: d.length > 1 }) as unknown as Case;
const dates = new Map<string, string>();
for (let m = 1; m <= 31; m++) {
  const day = String(m).padStart(2, '0');
  for (const month of ['2026-10', '2026-11', '2026-12']) dates.set(`${month}-${day}`, `${month}-${day}`);
}
const days = (x: Case | null) => x?.entries.map((e) => e.dateISO) ?? null;

describe('출력 기간', () => {
  const p = defaultPeriod([{ dateISO: '2026-10-01' }, { dateISO: '2026-11-03' }, { dateISO: '2026-10-30' }]);
  it('기본은 자료의 가장 최근 달', () => {
    expect(p.mode).toBe('month');
    expect(p.month).toBe('2026-11');
    expect(periodRange(p)).toEqual(['2026-11-01', '2026-11-30']);
    expect(periodLabel(p)).toBe('2026년11월');
  });
  it('직접 지정한 종료일에서 이어진 출결을 끊음 (12/1~12/7, 종료 12/4)', () => {
    const all = c('2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07');
    const first = clipToPeriod(all, { ...p, mode: 'range', from: '2026-12-01', to: '2026-12-04' }, dates)!;
    expect(days(first)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    expect(first.recordIds.length).toBe(4);
    expect(first.totalDays).toBe(5);
    const rest = clipToPeriod(all, { ...p, mode: 'range', from: '2026-12-05', to: '2026-12-31' }, dates)!;
    expect(days(rest)).toEqual(['2026-12-07']);
    expect(rest.merged).toBe(false);
    expect(all.entries.length).toBe(5); // 원본은 그대로
  });
  it('직접 지정(양 끝 포함, 순서가 바뀌어도 동작)과 전체', () => {
    const r = { ...p, mode: 'range' as const, from: '2026-10-15', to: '2026-10-01' };
    expect(clipToPeriod(c('2026-10-01'), r, dates)).not.toBeNull();
    expect(clipToPeriod(c('2026-10-15'), r, dates)).not.toBeNull();
    expect(clipToPeriod(c('2026-10-16'), r, dates)).toBeNull();
    const whole = c('2026-10-30', '2026-10-31');
    expect(clipToPeriod(whole, { ...p, mode: 'all' }, dates)).toBe(whole);
  });
});
