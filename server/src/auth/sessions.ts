/**
 * 会话管理（设计文档 §9.2）：随机 token + HttpOnly/SameSite=Strict cookie。
 * 会话存于内存（重启后需重新登录，私用场景可接受）。
 */
import { randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'mb_admin';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天滑动过期
export const CSRF_HEADER = 'x-musicbox-csrf';
export const CSRF_VALUE = '1';

interface SessionEntry {
  expiresAt: number;
}

export class SessionStore {
  private sessions = new Map<string, SessionEntry>();

  create(): string {
    const token = randomBytes(32).toString('hex');
    this.sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
    this.sweep();
    return token;
  }

  /** 校验并滑动续期 */
  isValid(token: string | undefined | null): boolean {
    if (!token) return false;
    const entry = this.sessions.get(token);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return false;
    }
    entry.expiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }

  destroy(token: string | undefined | null): void {
    if (token) this.sessions.delete(token);
  }

  /** 保留指定 token，销毁其余（改密码后用） */
  destroyAllExcept(token: string): void {
    for (const key of [...this.sessions.keys()]) {
      if (key !== token) this.sessions.delete(key);
    }
  }

  count(): number {
    return this.sessions.size;
  }

  private sweep(): void {
    if (this.sessions.size > 1000) {
      const now = Date.now();
      for (const [key, entry] of this.sessions) {
        if (entry.expiresAt <= now) this.sessions.delete(key);
      }
    }
  }
}

export function parseCookie(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(value);
      } catch {
        out[key] = value;
      }
    }
  }
  return out;
}

export function serializeSessionCookie(token: string | null, maxAgeSec: number): string {
  const parts = [
    `${SESSION_COOKIE}=${token ?? ''}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
  ];
  if (maxAgeSec > 0) parts.push(`Max-Age=${maxAgeSec}`);
  else parts.push('Max-Age=0');
  return parts.join('; ');
}