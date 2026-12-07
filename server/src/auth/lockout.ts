/**
 * 登录失败锁定（设计文档 §9.2）：5 次失败锁定 15 分钟。
 * 内存计数 + settings 表持久化（服务重启不解锁绕过）。
 */
import type { Db } from '../db.js';
import { getSettingJson, setSetting } from '../db.js';

const SETTING_KEY = 'lockout';
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000; // 15 分钟

interface LockoutState {
  fails: number;
  until: number; // 锁定截止时间戳（ms）
}

export class Lockout {
  constructor(private readonly db: Db) {}

  private load(): LockoutState {
    return getSettingJson<LockoutState>(this.db, SETTING_KEY, { fails: 0, until: 0 });
  }

  private save(state: LockoutState): void {
    setSetting(this.db, SETTING_KEY, JSON.stringify(state));
  }

  /** 当前是否处于锁定期；是则返回剩余毫秒 */
  lockedForMs(now = Date.now()): number {
    const state = this.load();
    if (state.until > now) return state.until - now;
    return 0;
  }

  isLocked(now = Date.now()): boolean {
    return this.lockedForMs(now) > 0;
  }

  registerFailure(now = Date.now()): { locked: boolean; lockedForMs: number } {
    const state = this.load();
    if (state.until > now) {
      // 锁定期内继续失败：顺延锁定
      state.until = now + LOCK_MS;
      this.save(state);
      return { locked: true, lockedForMs: state.until - now };
    }
    state.fails += 1;
    if (state.fails >= MAX_FAILURES) {
      state.until = now + LOCK_MS;
      state.fails = 0;
      this.save(state);
      return { locked: true, lockedForMs: LOCK_MS };
    }
    this.save(state);
    return { locked: false, lockedForMs: 0 };
  }

  reset(): void {
    this.save({ fails: 0, until: 0 });
  }
}