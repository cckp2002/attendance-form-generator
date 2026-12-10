import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import type { PdfEngine } from '../lib/pdf/generate';
import { buildZip, downloadBlob, printPdf } from '../lib/runtime';
import { SignApi, type Connection, type SignItem } from '../lib/sign/api';
import { loadSavedJob, monthLabel, resolveMonthCounts, type SavedJob } from '../lib/sign/saved';
import { PdfView, type BuiltInfo } from './PdfView';
import { Modal } from './ui';

interface Row {
  item: SignItem;
  count: number;
}

const done = (it: SignItem) => (it.require ? (!it.require.student || !!it.signed.student) && (!it.require.guardian || !!it.signed.guardian) : !!(it.signed.student || it.signed.guardian));

/** 엑셀을 올리지 않고, 드라이브에 저장된 서명 요청을 월별로 확인·내려받는 화면 */
export function SignArchive({ conn, engine, onSetup, onClose }: { conn: Connection | null; engine: PdfEngine | null; onSetup: () => void; onClose: () => void }) {
  const api = useMemo(() => (conn ? new SignApi(conn.url, conn.key) : null), [conn]);
  const [items, setItems] = useState<SignItem[] | null>(null);
  const [counts, setCounts] = useState<Record<string, Record<string, number>>>({});
  const [month, setMonth] = useState('');
  const [onlyDone, setOnlyDone] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ level: 'ok' | 'err'; text: string } | null>(null);
  const [preview, setPreview] = useState<SavedJob | null>(null);
  const [built, setBuilt] = useState<BuiltInfo | null>(null);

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

  const load = () =>
    run('저장된 서류 불러오는 중…', async () => {
      const list = await api!.list();
      const c = await resolveMonthCounts(api!, list, (n, t) => setBusy(`서류 월별 분류 중… ${n}/${t}`));
      setCounts(c);
      setItems(list);
      const months = [...new Set(list.flatMap((it) => Object.keys(c[it.token] ?? {})))].sort().reverse();
      setMonth((m) => (m && months.includes(m) ? m : months[0] ?? ''));
    });

  useEffect(() => {
    if (api) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const months = useMemo(() => [...new Set((items ?? []).flatMap((it) => Object.keys(counts[it.token] ?? {})))].sort().reverse(), [items, counts]);

  // 선택한 달의 학생별 최신 서명 요청 (같은 학생·같은 달에 링크를 다시 만들었으면 최신 것만)
  const rows: Row[] = useMemo(() => {
    const latest = new Map<string, Row>();
    for (const it of items ?? []) {
      const count = counts[it.token]?.[month];
      if (!count) continue;
      const k = it.studentKey ?? it.token;
      const cur = latest.get(k);
      if (!cur || cur.item.createdAt < it.createdAt) latest.set(k, { item: it, count });
    }
    const n = (r: Row) => [r.item.student?.grade ?? '', r.item.student?.classNo ?? '', String(r.item.student?.number ?? 0).padStart(3, '0')].join('-');
    return [...latest.values()].sort((a, b) => n(a).localeCompare(n(b)));
  }, [items, counts, month]);

  const target = onlyDone ? rows.filter((r) => done(r.item)) : rows;

  const download = (list: Row[], zip: boolean) =>
    run('PDF 만드는 중…', async () => {
      if (!engine) throw new Error('글꼴·양식을 아직 불러오는 중입니다. 잠시 후 다시 눌러 주세요.');
      const jobs = [];
      for (const r of list) jobs.push(await loadSavedJob(api!, r.item.token, month));
      if (!zip && jobs.length === 1) {
        const j = jobs[0];
        downloadBlob((await engine.build(j.docs, j.opts)).bytes, `${j.request.student.name}_${month}_출결서류.pdf`);
      } else {
        const z = new JSZip();
        for (const j of jobs) {
          const st = j.request.student;
          const folder = `${st.grade}-${st.classNo}_${String(st.number).padStart(2, '0')}_${st.name.replace(/[\\/:*?"<>|]+/g, '')}/`;
          const inner = await JSZip.loadAsync(await buildZip(engine, j.docs, j.opts, false));
          for (const [n, f] of Object.entries(inner.files)) if (!f.dir) z.file(folder + n, await f.async('uint8array'));
        }
        downloadBlob(await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), `출결서류_서명본_${month}.zip`, 'application/zip');
      }
      setMsg({ level: 'ok', text: `${monthLabel(month)} ${jobs.length}명의 서류를 내려받았습니다. 아직 서명하지 않은 칸은 비어 있습니다.` });
    });

  const openPreview = (r: Row) =>
    run('서류 불러오는 중…', async () => {
      setBuilt(null);
      setPreview(await loadSavedJob(api!, r.item.token, month));
    });

  const remove = (r: Row) => {
    if (!window.confirm(`${r.item.student?.name ?? '이 학생'}의 서명 요청을 삭제할까요?\n이 링크의 서류와 서명이 모두(다른 달 서류 포함) 드라이브 휴지통으로 이동하며, 링크도 더 이상 열리지 않습니다.`)) return;
    void run('삭제 중…', async () => {
      await api!.remove([r.item.token]);
      await load();
      setMsg({ level: 'ok', text: '삭제했습니다.' });
    });
  };

  if (!conn) {
    return (
      <Modal title="서명 서류 보관함" onClose={onClose} footer={<button className="btn" onClick={onClose}>닫기</button>}>
        <div className="notice warn">먼저 내 구글 드라이브를 연동해야 합니다.</div>
        <button className="btn primary" onClick={onSetup}>서명 연동 설정하기</button>
      </Modal>
    );
  }

  return (
    <Modal wide title="서명 서류 보관함 (엑셀 없이 확인·내려받기)" onClose={() => (preview ? setPreview(null) : onClose())}
      footer={<>
        <button className="btn" disabled={!!busy} onClick={load}>새로고침</button>
        <button className="btn primary" disabled={!!busy || !engine || !target.length} onClick={() => download(target, true)}>
          {monthLabel(month || '0000-00')} {onlyDone ? '서명 완료분 ' : ''}전체 ZIP 받기 ({target.length}명)
        </button>
      </>}>
      <div className="notice info small">
        링크를 만들어 드라이브에 저장된 서류를 <b>월별</b>로 보여 줍니다. 월을 고른 뒤 그 달의 서류만 확인·내려받으세요.
        링크를 만든 학생의 서류만 있고, 링크를 만든 시점의 내용입니다.
      </div>
      {busy && <div className="muted small"><span className="spinner" /> {busy}</div>}
      {msg && <div className={`notice ${msg.level}`} role="status">{msg.text}</div>}
      {items && months.length === 0 && !busy && <div className="muted">저장된 서명 요청이 없습니다.</div>}
      {months.length > 0 && (
        <>
          <div className="row" style={{ margin: '8px 0' }}>
            <b>월 선택</b>
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="월 선택">
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
            <span className="muted small">{rows.length}명 · 서명 완료 {rows.filter((r) => done(r.item)).length}명 · 대기 {rows.filter((r) => !done(r.item)).length}명</span>
            <label className="row small"><input type="checkbox" checked={onlyDone} onChange={(e) => setOnlyDone(e.target.checked)} /> 서명 완료된 학생만 ZIP에 담기</label>
          </div>
          <div className="tablewrap">
            <table style={{ minWidth: 620 }}>
              <thead><tr><th>학생</th><th>{monthLabel(month)} 서류</th><th>서명 상태</th><th>작업</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.item.token}>
                    <td><b>{r.item.student?.name ?? '(알 수 없음)'}</b><div className="muted small">{r.item.student ? `${r.item.student.grade}-${r.item.student.classNo} ${r.item.student.number}번` : ''}</div></td>
                    <td>{r.count}건</td>
                    <td>
                      {r.item.signed.student && <span className="badge ok">학생 ✓</span>} {r.item.signed.guardian && <span className="badge ok">학부모 ✓</span>}
                      {!r.item.signed.student && !r.item.signed.guardian && <span className="badge warn">서명 대기</span>}
                      {(r.item.signed.student || r.item.signed.guardian) && !done(r.item) && <span className="badge warn">일부 대기</span>}
                    </td>
                    <td className="row">
                      <button className="btn sm" disabled={!!busy || !engine} onClick={() => openPreview(r)}>미리보기</button>
                      <button className="btn sm primary" disabled={!!busy || !engine} onClick={() => download([r], false)}>PDF 받기</button>
                      <button className="btn sm danger" disabled={!!busy} onClick={() => remove(r)}>삭제</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {preview && (
        <Modal wide title={`미리보기 — ${preview.request.student.name} · ${monthLabel(month)} ${preview.docs.length}건`} onClose={() => setPreview(null)}
          footer={<>
            <button className="btn" disabled={!built} onClick={() => built && downloadBlob(built.bytes, `${preview.request.student.name}_${month}_출결서류.pdf`)}>PDF 다운로드</button>
            <button className="btn navy" disabled={!built} onClick={() => built && printPdf(built.bytes)}>🖨 인쇄</button>
          </>}>
          <div className="row small" style={{ marginBottom: 6 }}>
            {preview.signed.student && <span className="badge ok">학생 서명 ✓</span>}
            {preview.signed.guardian && <span className="badge ok">학부모 서명 ✓</span>}
            {!preview.signed.student && !preview.signed.guardian && <span className="badge warn">아직 서명 없음</span>}
          </div>
          <PdfView engine={engine} cases={preview.docs} opts={preview.opts} onBuilt={setBuilt} />
        </Modal>
      )}
    </Modal>
  );
}
