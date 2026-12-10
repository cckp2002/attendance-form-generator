import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

/** Google Apps Script 환경(DriveApp 등)을 흉내 내어 Code.gs를 그대로 실행한다. */
export function createMockServer(key: string) {
  const files = new Map<string, { content: string; trashed: boolean }>();
  const file = (name: string) => ({
    getName: () => name,
    getBlob: () => ({ getDataAsString: () => files.get(name)!.content }),
    setContent(c: string) { files.get(name)!.content = c; },
    setTrashed(t: boolean) { files.get(name)!.trashed = t; },
  });
  const live = () => [...files.entries()].filter(([, f]) => !f.trashed).map(([n]) => n);
  const folder = {
    getFilesByName(n: string) { const ok = live().filter((x) => x === n); let i = 0; return { hasNext: () => i < ok.length, next: () => file(ok[i++]) }; },
    getFiles() { const all = live(); let i = 0; return { hasNext: () => i < all.length, next: () => file(all[i++]) }; },
    createFile(n: string, c: string) { files.set(n, { content: c, trashed: false }); return file(n); },
  };
  const sandbox: Record<string, unknown> = {
    DriveApp: { getFoldersByName: () => ({ hasNext: () => true, next: () => folder }), createFolder: () => folder },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t: string) => ({ t, setMimeType() { return this; } }) },
    Utilities: { getUuid: () => crypto.randomUUID() },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    MimeType: { PLAIN_TEXT: 'text/plain' },
  };
  const src = fs.readFileSync(path.resolve(__dirname, '../../src/lib/sign/server/Code.gs'), 'utf8').replace('__KEY__', key);
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src + '\n;globalThis.__doPost = doPost; globalThis.__doGet = doGet;', ctx);
  const g = ctx as unknown as { __doPost(e: unknown): { t: string }; __doGet(): { t: string } };
  return {
    files,
    fetcher: async (_url: string, init: { body: string }) => ({ text: async () => g.__doPost({ postData: { contents: init.body } }).t }),
  };
}
