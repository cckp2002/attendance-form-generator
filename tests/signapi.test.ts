import { describe, expect, it } from 'vitest';
import { SignApi, SignError, buildLink, isWebAppUrl, parseLink, type SignRequest } from '../src/lib/sign/api';
import { createMockServer } from './helpers/mockGas';
import { loadSavedJob, monthCountsOf, resolveMonthCounts } from '../src/lib/sign/saved';
import { buildCases } from '../src/lib/merge';
import { buildCalendar } from '../src/lib/calendar';
import { sampleRecords } from '../src/lib/sample';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { PdfEngine } from '../src/lib/pdf/generate';
import { extractPages, loadAssets } from './helpers/pdfutil';

const URL_OK = 'https://script.google.com/macros/s/AKfycbxTEST_abc-123/exec';
const KEY = 'teacher-secret-key';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const req = (require: SignRequest['require']): SignRequest => ({
  v: 1, studentKey: '1-1-3-가상일', student: { grade: '1', classNo: '1', number: '3', name: '가상일' },
  guardianName: '가상학부모', require, docs: [], docFps: [],
  render: { issueDateISO: '', schoolName: '웅촌중학교', idFormat: 'text', calendar: { holidays: [], holidayRanges: [], extraSchoolDays: [], useDefaultHolidays: true } },
});

async function setup() {
  const srv = createMockServer(KEY);
  return { srv, teacher: new SignApi(URL_OK, KEY, srv.fetcher), anyone: new SignApi(URL_OK, '', srv.fetcher) };
}

describe('서명 서버 프로토콜 (Code.gs 실행)', () => {
  it('연결 시험: 비밀번호 일치 여부 확인', async () => {
    const { teacher, anyone } = await setup();
    expect(await teacher.ping()).toMatchObject({ ok: true, auth: true });
    expect(await anyone.ping()).toMatchObject({ ok: true, auth: false });
  });

  it('학부모만 서명: 학생 서명 없이 완료되고, 교사가 서명을 가져옴', async () => {
    const { teacher, anyone } = await setup();
    const token = await teacher.create(req({ student: false, guardian: true }));
    expect(token).toMatch(/^[0-9a-f]{24}$/);
    const got = await anyone.get(token);
    expect(got.request.require).toEqual({ student: false, guardian: true });
    await expect(anyone.submit(token, 'student', '가상일', PNG)).rejects.toMatchObject({ code: 'not_required' });
    await anyone.submit(token, 'guardian', '  가상   학부모 ', PNG);
    const [item] = await teacher.fetchSigned([token]);
    expect(item.names.guardian).toBe('가상 학부모');
    expect(item.sigs.guardian).toBe(PNG);
    expect(item.signed.student).toBeUndefined();
  });

  it('학생·학부모 모두: 각각 한 번만 제출, 중복 제출 거부', async () => {
    const { teacher, anyone } = await setup();
    const token = await teacher.create(req({ student: true, guardian: true }));
    await anyone.submit(token, 'student', '가상일', PNG);
    await expect(anyone.submit(token, 'student', '다른사람', PNG)).rejects.toMatchObject({ code: 'already_signed' });
    await anyone.submit(token, 'guardian', '가상학부모', PNG);
    const list = await teacher.list();
    expect(list[0].signed.student && list[0].signed.guardian).toBeTruthy();
    expect(list[0].require).toEqual({ student: true, guardian: true });
  });

  it('보안: 교사 전용 기능은 비밀번호 없이 불가, 잘못된 토큰·서명 거부', async () => {
    const { teacher, anyone, srv } = await setup();
    const token = await teacher.create(req({ student: true, guardian: true }));
    await expect(anyone.create(req({ student: true, guardian: true }))).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(anyone.list()).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(anyone.fetchSigned([token])).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(anyone.remove([token])).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(anyone.get('../../etc/passwd')).rejects.toMatchObject({ code: 'not_found' });
    await expect(anyone.get('a'.repeat(40))).rejects.toMatchObject({ code: 'not_found' });
    await expect(anyone.submit(token, 'guardian', '가상', 'javascript:alert(1)')).rejects.toMatchObject({ code: 'bad_signature' });
    await expect(anyone.submit(token, 'guardian', '가상', 'data:image/png;base64,' + 'A'.repeat(300000))).rejects.toMatchObject({ code: 'bad_signature' });
    await expect(anyone.submit(token, 'guardian', '   ', PNG)).rejects.toMatchObject({ code: 'name_required' });
    expect(srv.files.size).toBe(1);
  });

  it('삭제하면 링크가 더 이상 열리지 않음', async () => {
    const { teacher, anyone } = await setup();
    const token = await teacher.create(req({ student: true, guardian: false }));
    expect((await teacher.remove([token])).removed).toBe(1);
    await expect(anyone.get(token)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('로그인 화면(HTML)이 오면 접근 권한 안내', async () => {
    const api = new SignApi(URL_OK, KEY, async () => ({ text: async () => '<html>Sign in</html>' }));
    await expect(api.ping()).rejects.toSatisfy((e: SignError) => e.code === 'not_public' && /모든 사용자/.test(e.message));
  });
});

describe('엑셀 없이 저장된 서류 내려받기', () => {
  it('목록에 학생·서류 수가 있고, 저장본으로 서명이 든 PDF를 만든다', async () => {
    const { teacher, anyone, srv } = await setup();
    const cal = buildCalendar(DEFAULT_SETTINGS);
    const docs = buildCases(sampleRecords(), cal).filter((c) => c.docType).slice(0, 3);
    const r0 = req({ student: false, guardian: true });
    const token = await teacher.create({ ...r0, docs, docFps: docs.map(() => 'x'), render: { ...r0.render, calendar: DEFAULT_SETTINGS } });
    expect(token).toMatch(/^[0-9a-f]{24}$/);
    const [it] = await teacher.list();
    expect(it.student?.name).toBe('가상일');
    expect(it.docCount).toBe(3);
    const { createCanvas } = await import('@napi-rs/canvas');
    const cv = createCanvas(200, 80);
    const g = cv.getContext('2d');
    g.strokeStyle = '#0b2a8a';
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(10, 60); g.lineTo(100, 10); g.lineTo(190, 60); g.stroke();
    const REAL = cv.toDataURL('image/png');
    await anyone.submit(token, 'guardian', '가상 학부모', REAL);
    // 프로그램을 껐다 켠 것처럼, 메모리의 서류 없이 서버 저장본만으로 만든다
    const job = await loadSavedJob(new SignApi(URL_OK, KEY, srv.fetcher), token);
    expect(job.docs).toHaveLength(3);
    expect(job.docs.every((d) => d.signGuardian === REAL && !d.signStudent && d.guardianName === '가상 학부모')).toBe(true);
    const r = await new PdfEngine(loadAssets()).build(job.docs, job.opts);
    const pages = (await extractPages(r.bytes)).map((p) => p.replace(/\s+/g, ''));
    expect(pages.filter((p) => p.includes('가상학부모')).length).toBe(3);
  });
});

describe('보관함: 월별 분류', () => {
  it('서류를 달별로 나누고, 선택한 달의 서류만 불러온다 (서버 v3 목록·예전 서버 모두)', async () => {
    const { teacher, srv } = await setup();
    const cal = buildCalendar(DEFAULT_SETTINGS);
    const docs = buildCases(sampleRecords(), cal).filter((c) => c.docType);
    const counts = monthCountsOf(docs);
    const months = Object.keys(counts).sort();
    expect(months.length).toBeGreaterThanOrEqual(2); // 예시 데이터에 달이 바뀌는 결석이 있음
    const r0 = req({ student: true, guardian: true });
    const token = await teacher.create({ ...r0, docs, docFps: docs.map(() => 'x'), render: { ...r0.render, calendar: DEFAULT_SETTINGS } });
    const [it] = await teacher.list();
    expect(it.monthCounts).toEqual(counts);
    // 예전 서버처럼 monthCounts가 없어도 요청을 열어 계산
    const old = { ...it, monthCounts: undefined };
    expect((await resolveMonthCounts(teacher, [old]))[token]).toEqual(counts);
    const api = new SignApi(URL_OK, KEY, srv.fetcher);
    const m0 = months[0];
    const job = await loadSavedJob(api, token, m0);
    expect(job.docs).toHaveLength(counts[m0]);
    expect(job.docs.every((d) => d.entries[0].dateISO.startsWith(m0))).toBe(true);
    expect((await loadSavedJob(api, token)).docs).toHaveLength(docs.length);
  });
});

describe('링크', () => {
  it('짧은 링크: 인코딩 문자 없이 ID만 담기고, 예전 긴 링크도 열림', () => {
    const token = 'a1'.repeat(12);
    const link = buildLink('https://x.github.io/app/', token, URL_OK);
    expect(link).toBe('https://x.github.io/app/#/s/' + token + '/AKfycbxTEST_abc-123');
    expect(link).not.toContain('%');
    expect(parseLink(link.slice(link.indexOf('#')))).toEqual({ token, serverUrl: URL_OK });
    const dom = 'https://script.google.com/a/macros/ulsanedu.kr/s/AKfycbxZ/exec';
    const l2 = buildLink('https://x/', token, dom);
    expect(parseLink(l2.slice(l2.indexOf('#')))).toEqual({ token, serverUrl: dom });
    const legacy = '#/sign/' + 'b2'.repeat(20) + '/' + encodeURIComponent(URL_OK);
    expect(parseLink(legacy)).toEqual({ token: 'b2'.repeat(20), serverUrl: URL_OK });
    // 학생용/학부모용 링크는 끝 표시로 구분
    const ls = buildLink('https://x/', token, URL_OK, 'student');
    const lg = buildLink('https://x/', token, dom, 'guardian');
    expect(ls.endsWith('/s')).toBe(true);
    expect(parseLink(ls.slice(ls.indexOf('#')))).toEqual({ token, serverUrl: URL_OK, role: 'student' });
    expect(parseLink(lg.slice(lg.indexOf('#')))).toEqual({ token, serverUrl: dom, role: 'guardian' });
  });
});

describe('링크(기존)', () => {
  it('주소 검증과 링크 만들기/해석', () => {
    expect(isWebAppUrl(URL_OK)).toBe(true);
    expect(isWebAppUrl('https://evil.example.com/macros/s/x/exec')).toBe(false);
    expect(isWebAppUrl('https://script.google.com/macros/s/abc/dev')).toBe(false);
    const token = 'a1'.repeat(20);
    const link = buildLink('https://x.github.io/app/', token, URL_OK);
    expect(parseLink(link.slice(link.indexOf('#')))).toEqual({ token, serverUrl: URL_OK });
    expect(parseLink('#/sign/' + token + '/' + encodeURIComponent('https://evil.example.com/exec'))).toBeNull();
  });
});
