import { useEffect, useMemo, useState } from 'react';
import { SignApi, buildLink, type Connection, type LinkRole, type SignItem, type SignRequest } from '../lib/sign/api';
import { docFingerprint } from '../lib/sign/fingerprint';
import { fileNameFor, type PdfEngine, type PdfOptions } from '../lib/pdf/generate';
import { buildZip, downloadBlob } from '../lib/runtime';
import { loadSavedJob } from '../lib/sign/saved';
import type { Case, Settings } from '../lib/types';
import { Modal } from './ui';

export interface SignedApply {
  studentKey: string;
  fps: string[];
  signStudent?: string;
  signGuardian?: string;
  guardianName?: string;
}

type Need = 'both' | 'student' | 'guardian';
const NEED_LABEL: Record<Need, string> = { both: '학생 + 학부모', student: '학생만', guardian: '학부모만' };
const toRequire = (n: Need) => ({ student: n !== 'guardian', guardian: n !== 'student' });

const stripSig = (c: Case): Case => ({ ...c, signStudent: undefined, signGuardian: undefined });

export function SignPanel({ conn, engine, cases, opts, calendar, setGuardianName, onApply, onSetup, onClose }: {
  conn: Connection | null;
  engine: PdfEngine | null;
  cases: Case[];
  opts: PdfOptions;
  calendar: Pick<Settings, 'holidays' | 'holidayRanges' | 'extraSchoolDays' | 'useDefaultHolidays'>;
  setGuardianName: (studentKey: string, name: string) => void;
  onApply: (a: SignedApply) => void;
  onSetup: () => void;
  onClose: () => void;
}) {
  const api = useMemo(() => (conn ? new SignApi(conn.url, conn.key) : null), [conn]);
  const students = useMemo(() => {
    const m = new Map<string, Case[]>();
    for (const c of cases) (m.get(c.studentKey) ?? m.set(c.studentKey, []).get(c.studentKey)!).push(c);
    return [...m.entries()].map(([key, docs]) => ({ key, docs, first: docs[0] }));
  }, [cases]);

  const [need, setNeed] = useState<Record<string, Need>>({});
  const [items, setItems] = useState<Record<string, SignItem>>({}); // studentKey → 최신 서명 요청
  const [saved, setSaved] = useState<SignItem[]>([]); // 드라이브에 저장된 모든 서명 요청(학생별 최신)
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ level: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const base = location.origin + location.pathname;

  const run = async (label: string, job: () => Promise<void>) => {
    setBusy(label);
    setMsg(null);
    try {
      await job();
    } catch (e) {
      setMsg({ level: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy('');
    }
  };

  const refresh = () =>
    run('현황 확인 중…', async () => {
      const list = await api!.list();
      const latest: Record<string, SignItem> = {};
      for (const it of list) if (it.studentKey && (!latest[it.studentKey] || latest[it.studentKey].createdAt < it.createdAt)) latest[it.studentKey] = it;
      setItems(latest);
      setSaved(Object.values(latest).sort((a, b) => (a.student?.grade ?? '').localeCompare(b.student?.grade ?? '') || (a.student?.classNo ?? '').localeCompare(b.student?.classNo ?? '') || Number(a.student?.number ?? 0) - Number(b.student?.number ?? 0)));
    });

  useEffect(() => {
    if (api) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const create = (keys: string[]) =>
    run('링크 만드는 중…', async () => {
      const next = { ...items };
      for (const key of keys) {
        const s = students.find((x) => x.key === key)!;
        const n = need[key] ?? 'both';
        const docs = s.docs.map(stripSig);
        const req: SignRequest = {
          v: 1, studentKey: key,
          student: { grade: s.first.grade, classNo: s.first.classNo, number: s.first.number, name: s.first.name },
          guardianName: s.first.guardianName,
          require: toRequire(n),
          docs,
          docFps: docs.map((d) => docFingerprint(d, opts)),
          render: { issueDateISO: opts.issueDateISO, schoolName: opts.schoolName, teacherName: opts.teacherName, attachment: opts.attachment, idFormat: opts.idFormat, calendar },
        };
        const token = await api!.create(req);
        next[key] = { token, createdAt: new Date().toISOString(), signed: {}, names: {}, studentKey: key, require: toRequire(n) };
      }
      setItems(next);
      void refresh();
      setMsg({ level: 'ok', text: `${keys.length}명의 서명 링크를 만들었습니다. 복사해서 학생·학부모에게 보내세요.` });
    });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ level: 'ok', text: '복사했습니다.' });
    } catch {
      setMsg({ level: 'warn', text: '자동 복사가 막혀 있습니다. 링크 칸을 눌러 직접 복사하세요.' });
    }
  };
  // 서명자별로 따로 보낼 수 있도록 학생용·학부모용 링크를 구분한다 (받는 서명이 하나뿐이면 그 링크만)
  const ROLE_LABEL: Record<LinkRole, string> = { student: '학생', guardian: '학부모' };
  const rolesOf = (it: SignItem): LinkRole[] => (['student', 'guardian'] as LinkRole[]).filter((r) => it.require?.[r] ?? true);
  const linksOf = (it: SignItem) => rolesOf(it).map((r) => ({ role: r, label: ROLE_LABEL[r], link: buildLink(base, it.token, conn!.url, r) }));

  /** 저장된 서류(엑셀 없이)를 PDF로 내려받기 */
  const downloadSaved = (list: SignItem[], zip: boolean) =>
    run('PDF 만드는 중…', async () => {
      if (!engine) throw new Error('글꼴·양식을 아직 불러오는 중입니다. 잠시 후 다시 눌러 주세요.');
      const jobs = [];
      for (const it of list) jobs.push(await loadSavedJob(api!, it.token));
      if (!zip && jobs.length === 1) {
        const j = jobs[0];
        const r = await engine.build(j.docs, j.opts);
        downloadBlob(r.bytes, `${j.request.student.name}_출결서류_${j.docs.length}건.pdf`);
      } else {
        const JSZip = (await import('jszip')).default;
        const z = new JSZip();
        for (const j of jobs) {
          const folder = `${j.request.student.grade}-${j.request.student.classNo}_${String(j.request.student.number).padStart(2, '0')}_${j.request.student.name.replace(/[\\/:*?"<>|]+/g, '')}/`;
          const bytes = await buildZip(engine, j.docs, j.opts, false);
          const inner = await JSZip.loadAsync(bytes);
          for (const [n, f] of Object.entries(inner.files)) if (!f.dir) z.file(folder + n, await f.async('uint8array'));
        }
        downloadBlob(await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), '출결서류_서명본.zip', 'application/zip');
      }
      setMsg({ level: 'ok', text: `${jobs.length}명의 서류를 내려받았습니다. 아직 서명하지 않은 칸은 비어 있습니다.` });
    });

  const noticeText = (name: string, n: number, link: string, who: string) =>
    `[${opts.schoolName}] 출결 서류 전자서명 요청 (${who})\n${name} 학생의 출결 서류 ${n}건입니다. ${who}께서 아래 링크에서 내용을 확인하고 서명해 주세요.\n${link}`;

  const importOne = (key: string) =>
    run('서명 불러오는 중…', async () => {
      const it = items[key];
      const [got] = await api!.fetchSigned([it.token]);
      const got2 = await api!.get(it.token);
      const fps = new Set(got2.request.docFps);
      const s = students.find((x) => x.key === key)!;
      const matching = s.docs.filter((d) => fps.has(docFingerprint(d, opts)));
      onApply({ studentKey: key, fps: [...fps], signStudent: got.sigs.student, signGuardian: got.sigs.guardian, guardianName: got.names.guardian });
      const changed = s.docs.length - matching.length;
      setMsg(changed
        ? { level: 'warn', text: `${s.first.name}: 서명 후 내용이 바뀐 서류 ${changed}건에는 서명을 넣지 않았습니다. 해당 서류는 새 링크로 다시 서명을 받으세요.` }
        : { level: 'ok', text: `${s.first.name}: 서명 ${matching.length}건에 반영했습니다. 출력 화면에서 확인하세요.` });
    });

  const remove = (key: string) =>
    run('삭제 중…', async () => {
      await api!.remove([items[key].token]);
      const n = { ...items };
      delete n[key];
      setItems(n);
      setMsg({ level: 'ok', text: '드라이브의 서명 요청을 삭제(휴지통)했습니다.' });
    });

  if (!conn) {
    return (
      <Modal title="전자서명 링크" onClose={onClose} footer={<button className="btn" onClick={onClose}>닫기</button>}>
        <div className="notice warn">먼저 내 구글 드라이브를 연동해야 합니다.</div>
        <button className="btn primary" onClick={onSetup}>서명 연동 설정하기</button>
      </Modal>
    );
  }

  const allText = students.filter((s) => items[s.key]).flatMap((s) => linksOf(items[s.key]).map((l) => `[${s.first.name} ${l.label}] ${l.link}`)).join('\n');
  return (
    <Modal wide title="전자서명 링크 · 현황" onClose={onClose}
      footer={<>
        <button className="btn" disabled={!!busy} onClick={refresh}>현황 새로고침</button>
        <button className="btn" disabled={!!busy || !engine || !saved.length} onClick={() => downloadSaved(saved, true)}>저장된 서류 전체 ZIP 받기</button>
        <button className="btn" disabled={!allText} onClick={() => copy(allText)}>만든 링크 전체 복사</button>
        <button className="btn primary" disabled={!!busy} onClick={() => create(students.filter((s) => !items[s.key]).map((s) => s.key))}>링크 없는 학생 모두 만들기</button>
      </>}>
      <div className="notice info small">
        학생 한 명당 링크 1개입니다. 링크 안에서 그 학생의 서류 전체를 보고, <b>한 번만 서명하면 모든 서류에 같은 서명</b>이 들어갑니다.
        서명자는 학생만 / 학부모만 / 둘 다 중에서 고르세요.
      </div>
      {busy && <div className="muted small"><span className="spinner" /> {busy}</div>}
      {msg && <div className={`notice ${msg.level}`} role="status">{msg.text}</div>}
      <div className="tablewrap">
        <table style={{ minWidth: 760 }}>
          <thead><tr><th>학생</th><th>서류</th><th>학부모 이름</th><th>받을 서명</th><th>링크 / 상태</th></tr></thead>
          <tbody>
            {students.map((s) => {
              const it = items[s.key];
              const fromServer: Need | undefined = it?.require ? (it.require.student && it.require.guardian ? 'both' : it.require.student ? 'student' : 'guardian') : undefined;
              const n = fromServer ?? need[s.key] ?? 'both';
              const done = it && (n === 'both' ? it.signed.student && it.signed.guardian : n === 'student' ? it.signed.student : it.signed.guardian);
              return (
                <tr key={s.key}>
                  <td><b>{s.first.name}</b><div className="muted small">{s.first.grade}-{s.first.classNo} {s.first.number}번</div></td>
                  <td>{s.docs.length}건</td>
                  <td><input type="text" value={s.first.guardianName ?? ''} onChange={(e) => setGuardianName(s.key, e.target.value)} placeholder="비워 두면 학부모가 입력" aria-label={`${s.first.name} 학부모 이름`} style={{ width: 130 }} disabled={!!it} /></td>
                  <td>
                    <select value={n} onChange={(e) => setNeed({ ...need, [s.key]: e.target.value as Need })} disabled={!!it} aria-label={`${s.first.name} 받을 서명`}>
                      {(Object.keys(NEED_LABEL) as Need[]).map((k) => <option key={k} value={k}>{NEED_LABEL[k]}</option>)}
                    </select>
                  </td>
                  <td>
                    {!it ? <button className="btn sm primary" disabled={!!busy} onClick={() => create([s.key])}>링크 만들기</button> : (
                      <>
                        {linksOf(it).map((l) => (
                          <div className="row" key={l.role} style={{ marginBottom: 4 }}>
                            <b style={{ minWidth: 44 }}>{l.label}용</b>
                            <input type="text" readOnly value={l.link} onFocus={(e) => e.currentTarget.select()} aria-label={`${s.first.name} ${l.label} 서명 링크`} style={{ width: 160 }} />
                            <button className="btn sm" onClick={() => copy(l.link)}>링크 복사</button>
                            <button className="btn sm" onClick={() => copy(noticeText(s.first.name, s.docs.length, l.link, l.label))}>안내문 복사</button>
                          </div>
                        ))}
                        <div className="row" style={{ marginTop: 4 }}>
                          {it.signed.student && <span className="badge ok">학생 서명 ✓</span>}
                          {it.signed.guardian && <span className="badge ok">학부모 서명 ✓</span>}
                          {!done && <span className="badge warn">서명 대기</span>}
                          {(it.signed.student || it.signed.guardian) && <button className="btn sm primary" disabled={!!busy} onClick={() => importOne(s.key)}>서명 서류에 반영</button>}
                          <button className="btn sm danger" disabled={!!busy} onClick={() => remove(s.key)}>삭제</button>
                        </div>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3 style={{ margin: '16px 0 6px' }}>드라이브에 저장된 서류 (엑셀 없이 내려받기)</h3>
      <p className="muted small" style={{ margin: '0 0 6px' }}>
        링크를 만든 서류는 내 드라이브에 저장되어 있어, 프로그램을 껐다 켜도 엑셀을 다시 올리지 않고 받을 수 있습니다.
        링크를 만든 학생의 서류만 해당하며, <b>링크를 만든 시점의 내용</b>으로 저장됩니다. 서명을 아직 못 받은 칸은 빈 채로 나옵니다.
      </p>
      {saved.length === 0 ? <div className="muted small">저장된 서명 요청이 없습니다.</div> : (
        <div className="tablewrap">
          <table style={{ minWidth: 640 }}>
            <thead><tr><th>학생</th><th>서류</th><th>서명 상태</th><th>작업</th></tr></thead>
            <tbody>
              {saved.map((it) => (
                <tr key={it.token}>
                  <td><b>{it.student?.name ?? '(알 수 없음)'}</b><div className="muted small">{it.student ? `${it.student.grade}-${it.student.classNo} ${it.student.number}번` : ''}</div></td>
                  <td>{it.docCount ?? '?'}건</td>
                  <td>
                    {it.signed.student && <span className="badge ok">학생 ✓</span>} {it.signed.guardian && <span className="badge ok">학부모 ✓</span>}
                    {!it.signed.student && !it.signed.guardian && <span className="badge warn">서명 대기</span>}
                  </td>
                  <td className="row">
                    <button className="btn sm primary" disabled={!!busy || !engine} onClick={() => downloadSaved([it], false)}>PDF 받기</button>
                    {linksOf(it).map((l) => <button key={l.role} className="btn sm" onClick={() => copy(noticeText(it.student?.name ?? '', it.docCount ?? 0, l.link, l.label))}>{l.label}용 안내문 복사</button>)}
                    <button className="btn sm danger" disabled={!!busy} onClick={async () => { await run('삭제 중…', async () => { await api!.remove([it.token]); setMsg({ level: 'ok', text: '드라이브의 서명 요청을 삭제(휴지통)했습니다.' }); }); void refresh(); }}>삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">서류 내용을 고치면 이미 만든 링크의 서류에는 반영되지 않습니다. 그 경우 `삭제` 후 링크를 다시 만들어 서명을 받으세요. 서명 완료 후에는 `삭제`로 드라이브의 서류·서명 원본을 정리할 수 있습니다.</p>
    </Modal>
  );
}
