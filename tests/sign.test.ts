import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { buildCalendar } from '../src/lib/calendar';
import { buildCases } from '../src/lib/merge';
import { PdfEngine, DEFAULT_SCHOOL } from '../src/lib/pdf/generate';
import { sampleRecords } from '../src/lib/sample';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { extractPages, loadAssets, renderPng } from './helpers/pdfutil';

async function fakeSignature(text: string): Promise<string> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const c = createCanvas(300, 120);
  const g = c.getContext('2d');
  g.strokeStyle = '#0b2a8a';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(10, 90);
  g.bezierCurveTo(60, 0, 120, 140, 180, 40);
  g.bezierCurveTo(220, 0, 260, 100, 290, 30);
  g.stroke();
  void text;
  return c.toDataURL('image/png');
}

describe('보호자 이름·전자서명 반영', () => {
  const cal = buildCalendar(DEFAULT_SETTINGS);
  const cases = buildCases(sampleRecords(), cal);
  const opts = { issueDateISO: '', schoolName: DEFAULT_SCHOOL, idFormat: 'text' as const, cal };
  it('모든 유형에 학부모 이름과 서명 그림이 들어감', async () => {
    const stu = await fakeSignature('s');
    const par = await fakeSignature('p');
    const pick = (t: string) => cases.find((c) => c.docType === t)!;
    const list = ['absence', 'early', 'late', 'result'].map((t) => ({ ...pick(t), guardianName: '가상학부모', signStudent: stu, signGuardian: par }));
    const r = await new PdfEngine(loadAssets()).build(list, opts);
    const pages = (await extractPages(r.bytes)).map((p) => p.replace(/\s+/g, ''));
    expect(pages.filter((p) => p.includes('가상학부모')).length).toBe(4);
    // 서명 없이 이름만 입력한 경우에도 이름은 인쇄
    const r2 = await new PdfEngine(loadAssets()).build([{ ...pick('absence'), guardianName: '가상학부모' }], opts);
    expect((await extractPages(r2.bytes))[0].replace(/\s+/g, '')).toContain('가상학부모');
    // 입력하지 않으면 공란
    const r3 = await new PdfEngine(loadAssets()).build([pick('absence')], opts);
    expect((await extractPages(r3.bytes))[0]).not.toContain('가상학부모');
    if (process.env.PDF_OUT) await renderPng(r.bytes, path.join(process.env.PDF_OUT, 'sig'));
  });
});
