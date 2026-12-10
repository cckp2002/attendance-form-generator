import { buildCalendar } from '../calendar';
import type { PdfOptions } from '../pdf/generate';
import type { Case } from '../types';
import type { SignApi, SignItem, SignRequest, SignStatus } from './api';

export interface SavedJob {
  request: SignRequest;
  signed: SignStatus;
  /** 서명 그림과 학부모 이름이 들어간, 링크를 만들 때의 서류 */
  docs: Case[];
  opts: PdfOptions;
}

/** 서류가 속한 달(YYYY-MM) — 출결 첫 날짜 기준. 달이 바뀌면 서류가 나뉘므로 서류 하나는 한 달에 속한다. */
export const docMonth = (c: Case): string => (c.entries[0]?.dateISO ?? '').slice(0, 7);

export function monthCountsOf(docs: Case[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const c of docs) {
    const k = docMonth(c);
    if (k) m[k] = (m[k] ?? 0) + 1;
  }
  return m;
}

export const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`;

/** 드라이브에 저장된 서명 요청 하나를 불러와 엑셀 없이 PDF를 만들 수 있는 형태로 돌려준다. month를 주면 그 달의 서류만 담는다. */
export async function loadSavedJob(api: SignApi, token: string, month?: string): Promise<SavedJob> {
  const [got, [signed]] = await Promise.all([api.get(token), api.fetchSigned([token])]);
  const guardianName = signed?.names.guardian ?? got.request.guardianName;
  const docs = got.request.docs
    .filter((d) => !month || docMonth(d) === month)
    .map((d): Case => ({
      ...d,
      guardianName: guardianName ?? d.guardianName,
      signStudent: signed?.sigs.student,
      signGuardian: signed?.sigs.guardian,
    }));
  return { request: got.request, signed: got.signed, docs, opts: { ...got.request.render, cal: buildCalendar(got.request.render.calendar) } };
}

/** 월별 서류 수. 서버 스크립트가 예전 버전이라 monthCounts가 없으면 요청을 직접 열어 계산한다. */
export async function resolveMonthCounts(api: SignApi, items: SignItem[], onProgress?: (n: number, total: number) => void): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  const missing: SignItem[] = [];
  for (const it of items) (it.monthCounts ? (out[it.token] = it.monthCounts) : missing.push(it));
  let done = 0;
  const queue = [...missing];
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      try {
        out[it.token] = monthCountsOf((await api.get(it.token)).request.docs);
      } catch {
        out[it.token] = {};
      }
      onProgress?.(++done, missing.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}
