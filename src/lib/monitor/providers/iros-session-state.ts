import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { BrowserContextOptions } from 'playwright';

export type IrosOperatorAuthorization = {
  origin: string;
  expiresAt: string;
  approvedByOperator: true;
  approvalReference: string;
};
type SessionState = Exclude<BrowserContextOptions['storageState'], string | undefined>;
const maxBytes = 1_000_000;

export async function loadProtectedIrosSessionState(path: string, origin: string): Promise<SessionState> {
  const rejected = () => new Error('승인된 브라우저 세션 파일을 읽을 수 없습니다.');
  try {
    if (!isAbsolute(path) || typeof process.getuid !== 'function' || !constants.O_NOFOLLOW) throw rejected();
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) ||
          stat.size < 1 || stat.size >= maxBytes) throw rejected();
      const bytes = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== stat.size) throw rejected();
      const state = JSON.parse(bytes.toString('utf8', 0, offset)) as SessionState;
      const hostname = new URL(origin).hostname;
      if (!state || !Array.isArray(state.cookies) || !state.cookies.length ||
          !Array.isArray(state.origins) ||
          state.origins.some(entry => entry?.origin !== origin) ||
          state.cookies.some(cookie => {
            if (!cookie || typeof cookie.domain !== 'string' || cookie.secure !== true) return true;
            const domain = cookie.domain.replace(/^\./, '');
            return !domain || (domain !== hostname && domain !== hostname.replace(/^www\./, ''));
          })) throw rejected();
      return state;
    } finally {
      await file.close();
    }
  } catch {
    // Parsing/path exceptions can include session contents or local file locations.
    throw rejected();
  }
}
