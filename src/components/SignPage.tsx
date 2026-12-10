import { useEffect, useMemo, useRef, useState } from 'react';
import { buildCalendar } from '../lib/calendar';
import type { PdfEngine, PdfOptions } from '../lib/pdf/generate';
import { makeEngine } from '../lib/runtime';
import { SignApi, SignError, type SignRequest, type SignStatus } from '../lib/sign/api';
import { shortPeriod } from '../lib/format';
import { DOC_LABEL } from '../lib/types';
import { PdfView } from './PdfView';
import { SignaturePad, type PadHandle } from './SignaturePad';

type Role = 'student' | 'guardian';

/** 학생·학부모가 링크로 들어와 서류를 확인하고 서명하는 화면 (로그인 불필요) */
export function SignPage({ token, serverUrl, role }: { token: string; serverUrl: string; role?: Role }) {
  const api = useMemo(() => new SignApi(serverUrl, ''), [serverUrl]);
  const [req, setReq] = useState<SignRequest | null>(null);
  const [signed, setSigned] = useState<SignStatus>({});
  const [error, setError] = useState('');
  const [engine, setEngine] = useState<PdfEngine | null>(null);
  const [names, setNames] = useState<Record<Role, string>>({ student: '', guardian: '' });
  const [agree, setAgree] = useState(false);
  const [empty, setEmpty] = useState<Record<Role, boolean>>({ student: true, guardian: true });
  const [busy, setBusy] = useState(false);
  const pads = { student: useRef<PadHandle>(null), guardian: useRef<PadHandle>(null) };

  useEffect(() => {
    api.get(token).then((r) => {
      setReq(r.request);
      setSigned(r.signed);
      setNames({ student: r.request.student.name, guardian: r.request.guardianName ?? '' });
    }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    makeEngine(null).then(setEngine).catch(() => setError('서류 양식을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'));
  }, [api, token]);

  const cal = useMemo(() => (req ? buildCalendar(req.render.calendar) : null), [req]);
  const docs = useMemo(() => (req ? req.docs.map((d) => ({ ...d, guardianName: names.guardian.trim() || d.guardianName })) : []), [req, names.guardian]);
  const opts: PdfOptions | null = useMemo(() => (req && cal ? { ...req.render, cal } : null), [req, cal]);

  if (error) return <Shell><div className="notice err" role="alert">{error}</div></Shell>;
  if (!req || !cal || !opts) return <Shell><div className="muted"><span className="spinner" /> 불러오는 중…</div></Shell>;

  // 링크에 서명자(학생/학부모)가 정해져 있으면 그 서명란만 보여 준다
  const mine = (['student', 'guardian'] as Role[]).filter((r) => !role || r === role);
  const need = mine.filter((r) => req.require[r] && !signed[r]);
  const roleLabel: Record<Role, string> = { student: '학생', guardian: '학부모(보호자)' };
  const allDone = mine.every((r) => !req.require[r] || signed[r]);
  const notNeeded = !!role && !req.require[role];

  const submit = async () => {
    setError('');
    for (const r of need) {
      if (!names[r].trim()) return setError(`${roleLabel[r]} 이름을 입력해 주세요.`);
      if (pads[r].current?.isEmpty()) return setError(`${roleLabel[r]} 서명을 해 주세요.`);
    }
    if (!agree) return setError('내용 확인 및 동의에 체크해 주세요.');
    setBusy(true);
    try {
      let status = signed;
      for (const r of need) {
        const res = await api.submit(token, r, names[r].trim(), pads[r].current!.toPng()!);
        status = res.signed;
        setSigned(res.signed);
      }
      setSigned(status);
    } catch (e) {
      setError(e instanceof SignError ? e.message : '제출하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="card">
        <h2>{req.student.name} 학생 출결 서류 확인·서명</h2>
        <p className="muted small" style={{ margin: 0 }}>{req.student.grade}학년 {req.student.classNo}반 {req.student.number}번 · 서류 {req.docs.length}건</p>
        <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
          {req.docs.map((d) => <li key={d.id}>{d.docType ? DOC_LABEL[d.docType] : '서류'} — {d.category} {shortPeriod(d.entries, cal)} ({d.reason || '사유 없음'})</li>)}
        </ul>
      </div>

      {notNeeded ? (
        <div className="notice warn" role="alert">이 링크로는 {roleLabel[role!]} 서명을 받지 않습니다. 담임 선생님께 확인해 주세요.</div>
      ) : allDone ? (
        <div className="notice ok" role="status"><b>서명이 완료되었습니다.</b> 담임 선생님께 전달되었으니 이 창을 닫으셔도 됩니다.</div>
      ) : (
        <div className="card">
          <h2>서명하기</h2>
          <p className="muted small">아래 서류를 모두 확인한 뒤, 한 번만 서명하면 {req.docs.length}건의 서류에 같은 서명이 들어갑니다.</p>
          {need.map((r) => (
            <div key={r} style={{ marginBottom: 18 }}>
              <label className="row" style={{ marginBottom: 6 }}>
                <b>{roleLabel[r]} 이름</b>
                <input type="text" value={names[r]} onChange={(e) => setNames({ ...names, [r]: e.target.value })} aria-label={`${roleLabel[r]} 이름`} style={{ flex: 1, minWidth: 160 }} />
              </label>
              <SignaturePad ref={pads[r]} label={`${roleLabel[r]} 서명`} onChange={(v) => setEmpty((p) => ({ ...p, [r]: v }))} />
            </div>
          ))}
          {signed.student && req.require.student && <div className="notice ok small">학생 서명은 이미 제출되었습니다.</div>}
          {signed.guardian && req.require.guardian && <div className="notice ok small">학부모 서명은 이미 제출되었습니다.</div>}
          <label className="row" style={{ alignItems: 'flex-start' }}>
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 4 }} />
            <span>위 서류 {req.docs.length}건의 내용을 모두 확인했으며, 이 서명을 모든 서류에 사용하는 것에 동의합니다.</span>
          </label>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={busy || !agree || need.some((r) => empty[r])} onClick={submit}>{busy ? '제출 중…' : '서명 제출'}</button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>서류 내용</h2>
        <PdfView engine={engine} cases={docs} opts={opts} scale={1.1} />
      </div>
      <p className="muted small">서명과 이름은 담임 선생님의 구글 드라이브에만 저장되며, 확인서 작성 목적 외에는 사용되지 않습니다.</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="app">
      <header className="topbar"><h1>출결 서류 확인·전자서명</h1></header>
      <main className="main" style={{ maxWidth: 820 }}>{children}</main>
    </div>
  );
}
