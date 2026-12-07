import { parts, todayISO, validISO } from './dates';
import type { Case, RawRecord } from './types';

/** 출력 대상 기간. 기본은 월 단위 */
export interface Period {
  mode: 'month' | 'range' | 'all';
  month: string; // YYYY-MM
  from: string; // YYYY-MM-DD
  to: string;
}

export function monthBounds(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [validISO(y, m, 1)!, validISO(y, m, last)!];
}

/** 기본값: 올린 자료에서 가장 최근 달 */
export function defaultPeriod(records: Pick<RawRecord, 'dateISO'>[]): Period {
  const latest = records.map((r) => r.dateISO).sort().pop() ?? todayISO();
  const month = latest.slice(0, 7);
  const [from, to] = monthBounds(month);
  return { mode: 'month', month, from, to };
}

export function periodRange(p: Period): [string, string] {
  if (p.mode === 'all') return ['0000-01-01', '9999-12-31'];
  if (p.mode === 'month') return monthBounds(p.month);
  return p.from <= p.to ? [p.from, p.to] : [p.to, p.from];
}

/**
 * 설정한 기간에 맞춰 확인서를 자른다: 기간 안의 날짜만 남긴 확인서를 돌려주고, 남는 날짜가 없으면 null.
 * 원본 확인서는 바꾸지 않으며(같은 id), 수정은 원본에 적용된다.
 */
export function clipToPeriod(c: Case, p: Period, recordDates: Map<string, string>): Case | null {
  const [from, to] = periodRange(p);
  const inside = (iso: string) => iso >= from && iso <= to;
  const entries = c.entries.filter((e) => inside(e.dateISO));
  if (!entries.length) return null;
  if (entries.length === c.entries.length) return c;
  return {
    ...c,
    entries,
    recordIds: c.recordIds.filter((id) => inside(recordDates.get(id) ?? '')),
    merged: c.merged && entries.length > 1,
    totalDays: c.entries.length,
  };
}

/** 파일 이름·화면 표시용 */
export function periodLabel(p: Period): string {
  if (p.mode === 'all') return '전체기간';
  if (p.mode === 'month') {
    const [y, m] = p.month.split('-').map(Number);
    return `${y}년${m}월`;
  }
  const [from, to] = periodRange(p);
  const f = parts(from);
  const t = parts(to);
  return `${f.y}.${f.m}.${f.d}-${t.y}.${t.m}.${t.d}`;
}
