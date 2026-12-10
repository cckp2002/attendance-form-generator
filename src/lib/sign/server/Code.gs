/**
 * 출결 확인서 전자서명 서버 (Google Apps Script)
 * - 교사 본인의 구글 계정에서 실행되며, 모든 자료는 교사의 드라이브 '출결서명' 폴더에만 저장됩니다.
 * - 배포: 배포 > 새 배포 > 유형: 웹 앱 > 실행: 나 / 액세스: 모든 사용자
 */
const KEY = '__KEY__'; // 프로그램이 자동으로 채워 줍니다 (교사 전용 비밀번호)
const FOLDER_NAME = '출결서명';
const VERSION = 3;
const MAX_PNG = 250000; // 서명 그림 최대 크기(문자 수)

function doGet() {
  return json_({ ok: true, version: VERSION, message: '출결 서명 서버가 실행 중입니다.' });
}

function doPost(e) {
  let b = {};
  try {
    b = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return json_(handle_(b));
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function root_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function isToken_(t) {
  return typeof t === 'string' && /^[0-9a-f]{24,40}$/.test(t);
}

function fileOf_(token) {
  const it = root_().getFilesByName(token + '.json');
  return it.hasNext() ? it.next() : null;
}

function load_(token) {
  const f = fileOf_(token);
  return f ? { file: f, data: JSON.parse(f.getBlob().getDataAsString()) } : null;
}

function isTeacher_(b) {
  return typeof b.key === 'string' && b.key === KEY;
}

function handle_(b) {
  switch (b.action) {
    case 'ping':
      return { ok: true, version: VERSION, auth: isTeacher_(b) };

    // ── 교사 전용 ──
    case 'create': {
      if (!isTeacher_(b)) return { ok: false, error: 'unauthorized' };
      const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
      const data = { token: token, createdAt: new Date().toISOString(), request: b.request, signed: {}, sigs: {} };
      root_().createFile(token + '.json', JSON.stringify(data), MimeType.PLAIN_TEXT);
      return { ok: true, token: token };
    }
    case 'list': {
      if (!isTeacher_(b)) return { ok: false, error: 'unauthorized' };
      const out = [];
      const it = root_().getFiles();
      while (it.hasNext()) {
        const f = it.next();
        if (!/\.json$/.test(f.getName())) continue;
        const d = JSON.parse(f.getBlob().getDataAsString());
        const mc = {};
        ((d.request && d.request.docs) || []).forEach(function (c) {
          const m = c.entries && c.entries[0] && String(c.entries[0].dateISO).slice(0, 7);
          if (m) mc[m] = (mc[m] || 0) + 1;
        });
        out.push({ monthCounts: mc, token: d.token, createdAt: d.createdAt, signed: d.signed, names: d.names || {}, studentKey: d.request && d.request.studentKey, require: d.request && d.request.require, student: d.request && d.request.student, docCount: d.request && d.request.docs ? d.request.docs.length : 0 });
      }
      return { ok: true, items: out };
    }
    case 'fetch': {
      if (!isTeacher_(b)) return { ok: false, error: 'unauthorized' };
      const items = [];
      (b.tokens || []).forEach(function (t) {
        if (!isToken_(t)) return;
        const r = load_(t);
        if (r) items.push({ token: t, signed: r.data.signed, names: r.data.names || {}, sigs: r.data.sigs });
      });
      return { ok: true, items: items };
    }
    case 'remove': {
      if (!isTeacher_(b)) return { ok: false, error: 'unauthorized' };
      let n = 0;
      (b.tokens || []).forEach(function (t) {
        if (!isToken_(t)) return;
        const f = fileOf_(t);
        if (f) {
          f.setTrashed(true);
          n++;
        }
      });
      return { ok: true, removed: n };
    }

    // ── 학생·학부모 (링크의 고유 번호만 알면 됨) ──
    case 'get': {
      if (!isToken_(b.token)) return { ok: false, error: 'not_found' };
      const r = load_(b.token);
      if (!r) return { ok: false, error: 'not_found' };
      return { ok: true, request: r.data.request, signed: r.data.signed, names: r.data.names || {} };
    }
    case 'submit': {
      if (!isToken_(b.token)) return { ok: false, error: 'not_found' };
      const r = load_(b.token);
      if (!r) return { ok: false, error: 'not_found' };
      const d = r.data;
      const role = b.role;
      if (role !== 'student' && role !== 'guardian') return { ok: false, error: 'bad_role' };
      if (!d.request.require || !d.request.require[role]) return { ok: false, error: 'not_required' };
      if (d.signed[role]) return { ok: false, error: 'already_signed' };
      if (typeof b.png !== 'string' || b.png.indexOf('data:image/png;base64,') !== 0 || b.png.length > MAX_PNG) {
        return { ok: false, error: 'bad_signature' };
      }
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!name) return { ok: false, error: 'name_required' };
      d.names = d.names || {};
      d.names[role] = name;
      d.sigs[role] = b.png;
      d.signed[role] = new Date().toISOString();
      r.file.setContent(JSON.stringify(d));
      return { ok: true, signed: d.signed };
    }
    default:
      return { ok: false, error: 'unknown_action' };
  }
}
