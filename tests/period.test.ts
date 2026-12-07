import { describe, expect, it } from 'vitest';
import { defaultPeriod, inPeriod, periodLabel, periodRange } from '../src/lib/period';

const c = (...d: string[]) => ({ entries: d.map((dateISO) => ({ dateISO, periods: [] })) });

describe('출력 기간', () => {
  const p = defaultPeriod([{ dateISO: '2026-10-01' }, { dateISO: '2026-11-03' }, { dateISO: '2026-10-30' }]);
  it('기본은 자료의 가장 최근 달', () => {
    expect(p.mode).toBe('month');
    expect(p.month).toBe('2026-11');
    expect(periodRange(p)).toEqual(['2026-11-01', '2026-11-30']);
    expect(periodLabel(p)).toBe('2026년11월');
  });
  it('월을 걸친 연속 출결은 마지막 출결일의 달에만 포함', () => {
    const cross = c('2026-10-30', '2026-11-02');
    expect(inPeriod(cross, p)).toBe(true);
    expect(inPeriod(cross, { ...p, month: '2026-10' })).toBe(false);
  });
  it('직접 지정(양 끝 포함, 순서가 바뀌어도 동작)과 전체', () => {
    const r = { ...p, mode: 'range' as const, from: '2026-10-15', to: '2026-10-01' };
    expect(inPeriod(c('2026-10-01'), r)).toBe(true);
    expect(inPeriod(c('2026-10-15'), r)).toBe(true);
    expect(inPeriod(c('2026-10-16'), r)).toBe(false);
    expect(inPeriod(c('2020-01-01'), { ...p, mode: 'all' })).toBe(true);
  });
});
