import { resolveDates, type PdfOptions } from '../pdf/generate';
import type { Case } from '../types';

/**
 * 서류 내용 지문: 서명을 받은 뒤 서류 내용(날짜·사유 등)이 바뀌었는지 알아내는 용도.
 * (위·변조 방지용 암호화가 아니라 실수 방지용 간단한 해시)
 */
export function docFingerprint(c: Case, opts: Pick<PdfOptions, 'issueDateISO' | 'cal' | 'attachment' | 'teacherName'>): string {
  const d = resolveDates(c, opts);
  const s = JSON.stringify([
    c.docType, c.category, c.reason, c.studentKey,
    c.entries.map((e) => [e.dateISO, e.periods, e.periodOverride ?? '']),
    d.issue, d.confirm, c.attachment ?? opts.attachment ?? '', opts.teacherName ?? '',
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
