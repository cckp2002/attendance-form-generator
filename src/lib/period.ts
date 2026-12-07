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
 * 확인서가 기간에 속하는지는 "마지막 출결일"로 판단한다.
 * (확인서는 통합 단계에서 월 단위로 나뉘므로 월 선택에서는 그 달의 서류가 정확히 나온다.)
 */
export function inPeriod(c: Pick<Case, 'entries'>, p: Period): boolean {
  const [from, to] = periodRange(p);
  const last = c.entries.map((e) => e.dateISO).sort().pop();
  return !!last && last >= from && last <= to;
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
