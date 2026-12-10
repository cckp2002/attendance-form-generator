import type { Case, Settings } from '../types';

/** 서명 요청: 학생 1명의 서류 전체 + 필요한 서명자. 교사 드라이브에만 저장된다. */
export interface SignRequest {
  v: 1;
  studentKey: string;
  student: { grade: string; classNo: string; number: string; name: string };
  guardianName?: string;
  require: { student: boolean; guardian: boolean };
  docs: Case[];
  /** 서류별 내용 지문 (docs와 같은 순서) — 서명 후 내용 변경 감지용 */
  docFps: string[];
  /** 서류를 같은 모양으로 다시 그리기 위한 값 */
  render: {
    issueDateISO: string;
    schoolName: string;
    teacherName?: string;
    attachment?: string;
    idFormat: Settings['idFormat'];
    calendar: Pick<Settings, 'holidays' | 'holidayRanges' | 'extraSchoolDays' | 'useDefaultHolidays'>;
  };
}

export interface SignStatus {
  student?: string; // 서명 시각(ISO)
  guardian?: string;
}

export interface SignItem {
  token: string;
  createdAt: string;
  signed: SignStatus;
  names: { student?: string; guardian?: string };
  studentKey?: string;
  /** 이 링크에서 받는 서명 */
  require?: { student: boolean; guardian: boolean };
  /** 저장된 서류의 학생 정보·서류 수 (서버 스크립트 v2 이상) */
  student?: SignRequest['student'];
  docCount?: number;
  /** 월(YYYY-MM)별 서류 수 (서버 스크립트 v3 이상, 이전 버전은 없음) */
  monthCounts?: Record<string, number>;
}

export interface SignedItem extends SignItem {
  sigs: { student?: string; guardian?: string };
}

export class SignError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  unauthorized: '비밀번호가 맞지 않습니다. 스크립트를 이 프로그램이 만든 것으로 다시 붙여 넣어 배포했는지 확인하세요.',
  not_found: '서명 요청을 찾을 수 없습니다. 링크가 잘못되었거나 교사가 삭제했습니다.',
  already_signed: '이미 서명이 제출되었습니다.',
  not_required: '이 링크에서는 해당 서명을 받지 않습니다.',
  bad_signature: '서명 그림이 올바르지 않거나 너무 큽니다. 다시 서명해 주세요.',
  name_required: '이름을 입력해 주세요.',
  bad_role: '서명자 구분이 올바르지 않습니다.',
  bad_request: '요청 형식이 올바르지 않습니다.',
  unknown_action: '서버 스크립트가 오래되었습니다. 최신 스크립트로 다시 배포하세요.',
};

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ text(): Promise<string> }>;

export class SignApi {
  constructor(
    private url: string,
    private key: string,
    private fetcher: Fetcher = (u, i) => fetch(u, { ...i, redirect: 'follow' }),
  ) {}

  private async call<T extends { ok: boolean; error?: string }>(body: Record<string, unknown>): Promise<T> {
    let text: string;
    try {
      const res = await this.fetcher(this.url, {
        method: 'POST',
        // text/plain 이어야 브라우저가 사전 확인(CORS preflight) 없이 보낸다
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...body, key: this.key }),
      });
      text = await res.text();
    } catch {
      throw new SignError('network', '서버에 연결하지 못했습니다. 주소와 인터넷 연결을 확인하세요.');
    }
    let json: T;
    try {
      json = JSON.parse(text) as T;
    } catch {
      throw new SignError(
        'not_public',
        '서버가 JSON이 아닌 응답(로그인 화면 등)을 보냈습니다. 배포할 때 "액세스: 모든 사용자"로 설정했는지, 주소가 /exec 로 끝나는지 확인하세요.',
      );
    }
    if (!json.ok) throw new SignError(json.error ?? 'error', MESSAGES[json.error ?? ''] ?? `서버 오류: ${json.error}`);
    return json;
  }

  ping() {
    return this.call<{ ok: boolean; version: number; auth: boolean }>({ action: 'ping' });
  }
  async create(request: SignRequest): Promise<string> {
    return (await this.call<{ ok: boolean; token: string }>({ action: 'create', request })).token;
  }
  async list(): Promise<SignItem[]> {
    return (await this.call<{ ok: boolean; items: SignItem[] }>({ action: 'list' })).items;
  }
  async fetchSigned(tokens: string[]): Promise<SignedItem[]> {
    return (await this.call<{ ok: boolean; items: SignedItem[] }>({ action: 'fetch', tokens })).items;
  }
  remove(tokens: string[]) {
    return this.call<{ ok: boolean; removed: number }>({ action: 'remove', tokens });
  }
  get(token: string) {
    return this.call<{ ok: boolean; request: SignRequest; signed: SignStatus; names: SignItem['names'] }>({ action: 'get', token });
  }
  submit(token: string, role: 'student' | 'guardian', name: string, png: string) {
    return this.call<{ ok: boolean; signed: SignStatus }>({ action: 'submit', token, role, name, png });
  }
}

// ── 연결 정보 보관 (주소와 교사 비밀번호만. 학생 정보 아님) ──
const CONN_KEY = 'attendance-sign-connection-v1';
export interface Connection {
  url: string;
  key: string;
}

export function generateKey(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function loadConnection(): Connection | null {
  try {
    const p = JSON.parse(localStorage.getItem(CONN_KEY) ?? 'null');
    return p && typeof p.url === 'string' && typeof p.key === 'string' ? p : null;
  } catch {
    return null;
  }
}
export function saveConnection(c: Connection | null) {
  try {
    if (c) localStorage.setItem(CONN_KEY, JSON.stringify(c));
    else localStorage.removeItem(CONN_KEY);
  } catch {
    /* 저장이 막혀 있어도 사용 가능 */
  }
}

export function isWebAppUrl(u: string): boolean {
  return /^https:\/\/script\.google\.com\/(?:macros\/s|a\/[^/]+\/macros\/s|a\/macros\/[^/]+\/s)\/[\w-]+\/exec$/.test(u.trim());
}

/** 학생·학부모에게 보낼 링크. 서명 서버 주소는 링크에 함께 담긴다(비밀번호는 담지 않음). */
export type LinkRole = 'student' | 'guardian';

export function buildLink(base: string, token: string, serverUrl: string, role?: LinkRole): string {
  const tail = role ? (role === 'student' ? '/s' : '/g') : '';
  // 항상 같은 앞·뒷부분은 빼고 배포 ID만 담아 링크를 짧게 만든다
  const plain = serverUrl.match(/^https:\/\/script\.google\.com\/macros\/s\/([\w-]+)\/exec$/);
  if (plain) return `${base}#/s/${token}/${plain[1]}${tail}`;
  const dom = serverUrl.match(/^https:\/\/script\.google\.com\/a\/macros\/([^/]+)\/s\/([\w-]+)\/exec$/);
  if (dom) return `${base}#/s/${token}/${dom[2]}.${dom[1]}${tail}`; // ID에는 점이 없으므로 첫 점이 구분자
  return `${base}#/sign/${token}/${encodeURIComponent(serverUrl)}`;
}
export function parseLink(hash: string): { token: string; serverUrl: string; role?: LinkRole } | null {
  const short = hash.match(/^#\/s\/([0-9a-f]{24,40})\/([\w-]+)(?:\.([\w.-]+))?(?:\/([sg]))?$/);
  if (short) {
    const serverUrl = short[3]
      ? `https://script.google.com/a/macros/${short[3]}/s/${short[2]}/exec`
      : `https://script.google.com/macros/s/${short[2]}/exec`;
    const role: LinkRole | undefined = short[4] === 's' ? 'student' : short[4] === 'g' ? 'guardian' : undefined;
    return isWebAppUrl(serverUrl) ? { token: short[1], serverUrl, role } : null;
  }
  const m = hash.match(/^#\/sign\/([0-9a-f]{24,40})\/(.+)$/);
  if (!m) return null;
  try {
    const serverUrl = decodeURIComponent(m[2]);
    return isWebAppUrl(serverUrl) ? { token: m[1], serverUrl } : null;
  } catch {
    return null;
  }
}
