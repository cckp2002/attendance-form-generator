import { useMemo, useState } from 'react';
import codeGs from '../lib/sign/server/Code.gs?raw';
import { SignApi, generateKey, isWebAppUrl, saveConnection, type Connection } from '../lib/sign/api';
import { Modal } from './ui';

export function SignSetupDialog({ conn, onChange, onClose }: { conn: Connection | null; onChange: (c: Connection | null) => void; onClose: () => void }) {
  const [key] = useState(() => conn?.key ?? generateKey());
  const [url, setUrl] = useState(conn?.url ?? '');
  const [state, setState] = useState<{ level: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const script = useMemo(() => codeGs.replace('__KEY__', key), [key]);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setState({ level: 'err', text: '자동 복사가 막혀 있습니다. 아래 상자의 내용을 직접 선택해 복사(Ctrl+A, Ctrl+C)하세요.' });
    }
  };

  const connect = async () => {
    const u = url.trim();
    if (!isWebAppUrl(u)) return setState({ level: 'err', text: '웹 앱 주소 형식이 아닙니다. https://script.google.com/macros/s/…/exec 로 끝나는 주소를 붙여 넣으세요.' });
    setBusy(true);
    setState({ level: 'info', text: '연결을 시험하는 중…' });
    try {
      const r = await new SignApi(u, key).ping();
      if (!r.auth) {
        setState({ level: 'err', text: '서버에는 연결됐지만 비밀번호가 맞지 않습니다. 이 화면의 스크립트를 그대로 복사해 다시 배포했는지 확인하세요. (이전에 붙여 넣은 스크립트가 남아 있을 수 있습니다)' });
        return;
      }
      const c = { url: u, key };
      saveConnection(c);
      onChange(c);
      setState(r.version < 2
        ? { level: 'err', text: '연결은 되었지만 서버 스크립트가 예전 버전입니다. 위 스크립트를 다시 복사해 붙여 넣고 `배포 관리 > 편집(연필) > 버전: 새 버전 > 배포`로 업데이트해야 짧은 링크·저장 서류 내려받기를 쓸 수 있습니다.' }
        : { level: 'ok', text: '연동이 완료되었습니다. 이제 출력 단계에서 서명 링크를 만들 수 있습니다.' });
    } catch (e) {
      setState({ level: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal wide title="전자서명 연동 (내 구글 드라이브)" onClose={onClose}
      footer={<>
        {conn && <button className="btn danger" onClick={() => { saveConnection(null); onChange(null); setUrl(''); setState({ level: 'info', text: '연동을 해제했습니다. (드라이브의 자료는 그대로 남아 있습니다)' }); }}>연동 해제</button>}
        <button className="btn" onClick={onClose}>닫기</button>
      </>}>
      {conn && <div className="notice ok">현재 연동됨: <span className="small">{conn.url}</span></div>}
      <div className="notice info small">
        학부모·학생의 서명은 <b>선생님 본인의 구글 계정(교육청 계정) 드라이브</b>에만 저장됩니다. 이 프로그램 서버나 제3자에게는 저장되지 않습니다. 설정은 한 번만 하면 됩니다.
      </div>
      <ol style={{ paddingLeft: 20, lineHeight: 1.9 }}>
        <li>아래 <b>스크립트 복사</b> 버튼을 누릅니다. <button className="btn sm primary" onClick={copy}>{copied ? '복사됨 ✓' : '스크립트 복사'}</button></li>
        <li><a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com</a>에서 <b>새 프로젝트</b>를 열고, 기존 코드를 모두 지운 뒤 붙여 넣고 저장합니다. (교육청 구글 계정으로 로그인)</li>
        <li>오른쪽 위 <b>배포 → 새 배포 → 유형: 웹 앱</b>을 고르고 <b>다음 사용자로 실행: 나</b>, <b>액세스 권한: 모든 사용자</b>로 설정해 배포합니다. 권한 허용 화면이 나오면 허용합니다. (처음엔 "확인되지 않은 앱" 안내가 나올 수 있으며 <b>고급 → 이동</b>으로 진행)</li>
        <li>배포 후 나오는 <b>웹 앱 주소</b>(…/exec)를 복사해 아래에 붙여 넣고 <b>연결 시험</b>을 누릅니다.</li>
      </ol>
      <div className="row">
        <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/…/exec" aria-label="웹 앱 주소" style={{ flex: 1, minWidth: 260 }} />
        <button className="btn primary" disabled={busy || !url.trim()} onClick={connect}>연결 시험·저장</button>
      </div>
      {state && <div className={`notice ${state.level === 'ok' ? 'ok' : state.level === 'err' ? 'err' : 'info'}`} role="status">{state.text}</div>}
      <details style={{ marginTop: 12 }}>
        <summary className="small muted" style={{ cursor: 'pointer' }}>스크립트 내용 보기 (직접 확인하고 싶을 때)</summary>
        <textarea readOnly value={script} aria-label="서버 스크립트" style={{ width: '100%', height: 220, fontFamily: 'Consolas, monospace', fontSize: 12, marginTop: 6 }} onFocus={(e) => e.currentTarget.select()} />
      </details>
      <p className="muted small">연결 정보(주소·비밀번호)는 이 브라우저에만 저장됩니다. 공용 PC에서는 사용 후 `연동 해제`를 눌러 주세요.</p>
    </Modal>
  );
}
