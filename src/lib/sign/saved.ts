import { buildCalendar } from '../calendar';
import type { PdfOptions } from '../pdf/generate';
import type { Case } from '../types';
import type { SignApi, SignRequest, SignStatus } from './api';

export interface SavedJob {
  request: SignRequest;
  signed: SignStatus;
  /** 서명 그림과 학부모 이름이 들어간, 링크를 만들 때의 서류 */
  docs: Case[];
  opts: PdfOptions;
}

/** 드라이브에 저장된 서명 요청 하나를 불러와 엑셀 없이 PDF를 만들 수 있는 형태로 돌려준다. */
export async function loadSavedJob(api: SignApi, token: string): Promise<SavedJob> {
  const [got, [signed]] = await Promise.all([api.get(token), api.fetchSigned([token])]);
  const guardianName = signed?.names.guardian ?? got.request.guardianName;
  const docs = got.request.docs.map((d): Case => ({
    ...d,
    guardianName: guardianName ?? d.guardianName,
    signStudent: signed?.sigs.student,
    signGuardian: signed?.sigs.guardian,
  }));
  return { request: got.request, signed: got.signed, docs, opts: { ...got.request.render, cal: buildCalendar(got.request.render.calendar) } };
}
