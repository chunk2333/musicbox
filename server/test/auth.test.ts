/**
 * 单元测试：密码哈希、登录锁定、会话、限速、局域网判定、并发流限制
 * （设计文档 §9 安全设计）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { hashPassword, verifyPassword, passwordIssue, MIN_PASSWORD_LENGTH } from '../src/auth/password.js';
import { Lockout, MAX_FAILURES, LOCK_MS } from '../src/auth/lockout.js';
import { SessionStore, parseCookie, serializeSessionCookie, SESSION_COOKIE, SESSION_TTL_MS } from '../src/auth/sessions.js';
import { RateLimiter } from '../src/security/ratelimit.js';
import { isPrivateIp } from '../src/security/lan.js';
import { StreamGate } from '../src/security/streams.js';
import { openDb } from '../src/db.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('密码（scrypt）', () => {
  it('哈希可验证、错误密码不通过', () => {
    const hash = hashPassword('correct horse battery staple');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(verifyPassword('wrong password', hash)).toBe(false);
  });

  it('相同密码两次哈希不同（随机盐）', () => {
    expect(hashPassword('same-password')).not.toBe(hashPassword('same-password'));
  });

  it('空/损坏的存储值不通过', () => {
    expect(verifyPassword('x', null)).toBe(false);
    expect(verifyPassword('x', 'garbage')).toBe(false);
    expect(verifyPassword('x', 'scrypt$zz$yy')).toBe(false);
  });

  it('密码长度规则', () => {
    expect(passwordIssue('short')).not.toBeNull();
    expect(passwordIssue('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
    expect(passwordIssue('')).not.toBeNull();
  });
});

describe('登录失败锁定（5 次失败锁 15 分钟）', () => {
  let db: ReturnType<typeof openDb>;
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'musicbox-lock-'));
    db = openDb(path.join(tmp, 'test.db'));
  });
  afterEach(() => {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('少于 5 次失败不锁定', () => {
    const lockout = new Lockout(db);
    for (let i = 0; i < MAX_FAILURES - 1; i++) {
      const res = lockout.registerFailure();
      expect(res.locked).toBe(false);
    }
    expect(lockout.isLocked()).toBe(false);
  });

  it('第 5 次失败锁定 15 分钟', () => {
    const lockout = new Lockout(db);
    for (let i = 0; i < MAX_FAILURES - 1; i++) lockout.registerFailure();
    const res = lockout.registerFailure();
    expect(res.locked).toBe(true);
    expect(res.lockedForMs).toBe(LOCK_MS);
    expect(lockout.isLocked()).toBe(true);
    expect(lockout.lockedForMs()).toBeGreaterThan(LOCK_MS - 5000);
  });

  it('锁定过期后自动解锁', () => {
    vi.useFakeTimers();
    try {
      const lockout = new Lockout(db);
      const base = Date.now();
      vi.setSystemTime(base);
      for (let i = 0; i < MAX_FAILURES; i++) lockout.registerFailure();
      expect(lockout.isLocked()).toBe(true);
      vi.setSystemTime(base + LOCK_MS + 1000);
      expect(lockout.isLocked()).toBe(false);
      expect(lockout.lockedForMs()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('成功登录后计数重置', () => {
    const lockout = new Lockout(db);
    for (let i = 0; i < 3; i++) lockout.registerFailure();
    lockout.reset();
    for (let i = 0; i < MAX_FAILURES - 1; i++) {
      expect(lockout.registerFailure().locked).toBe(false);
    }
  });

  it('锁定状态持久化（新实例读取同一 db）', () => {
    const lockout1 = new Lockout(db);
    for (let i = 0; i < MAX_FAILURES; i++) lockout1.registerFailure();
    const lockout2 = new Lockout(db);
    expect(lockout2.isLocked()).toBe(true);
  });
});

describe('会话', () => {
  it('创建/校验/销毁', () => {
    const store = new SessionStore();
    const token = store.create();
    expect(store.isValid(token)).toBe(true);
    expect(store.isValid('bogus')).toBe(false);
    store.destroy(token);
    expect(store.isValid(token)).toBe(false);
  });

  it('滑动续期', () => {
    vi.useFakeTimers();
    try {
      const store = new SessionStore();
      const token = store.create();
      const ttl = SESSION_TTL_MS;
      vi.advanceTimersByTime(ttl / 2);
      expect(store.isValid(token)).toBe(true); // 半程有效并续期
      vi.advanceTimersByTime(ttl / 2);
      expect(store.isValid(token)).toBe(true); // 又续期（expiresAt 已推至 T0+2*ttl）
      vi.advanceTimersByTime(ttl + 1000);
      expect(store.isValid(token)).toBe(false); // 超过续期后的有效期
    } finally {
      vi.useRealTimers();
    }
  });

  it('cookie 序列化与解析', () => {
    const cookie = serializeSessionCookie('abc123', 3600);
    expect(cookie).toContain(`${SESSION_COOKIE}=abc123`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Max-Age=3600');
    const parsed = parseCookie(`${SESSION_COOKIE}=abc123; other=x`);
    expect(parsed[SESSION_COOKIE]).toBe('abc123');
    expect(parseCookie(undefined)).toEqual({});
  });

  it('登出序列化清除 cookie', () => {
    expect(serializeSessionCookie(null, 0)).toContain('Max-Age=0');
  });
});

describe('限速器', () => {
  it('超过阈值后拒绝', () => {
    const limiter = new RateLimiter(3, 60_000);
    expect(limiter.check('1.2.3.4')).toBe(true);
    expect(limiter.check('1.2.3.4')).toBe(true);
    expect(limiter.check('1.2.3.4')).toBe(true);
    expect(limiter.check('1.2.3.4')).toBe(false);
    // 其他 IP 不受影响
    expect(limiter.check('5.6.7.8')).toBe(true);
    limiter.dispose();
  });

  it('窗口过期后恢复', () => {
    vi.useFakeTimers();
    try {
      const limiter = new RateLimiter(1, 1000);
      expect(limiter.check('x')).toBe(true);
      expect(limiter.check('x')).toBe(false);
      vi.advanceTimersByTime(1001);
      expect(limiter.check('x')).toBe(true);
      limiter.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('局域网 IP 判定（§9.1）', () => {
  it('内网网段放行', () => {
    expect(isPrivateIp('192.168.1.100')).toBe(true);
    expect(isPrivateIp('192.168.123.50')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('172.31.255.254')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::ffff:192.168.1.2')).toBe(true);
  });

  it('公网地址拒绝', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('172.15.0.1')).toBe(false); // 172.16/12 之外
    expect(isPrivateIp('172.32.0.1')).toBe(false);
    expect(isPrivateIp('203.0.113.9')).toBe(false);
    expect(isPrivateIp(undefined)).toBe(false);
    expect(isPrivateIp('')).toBe(false);
  });
});

describe('并发流限制（§9.4）', () => {
  it('超过上限拒绝，释放后恢复', () => {
    const gate = new StreamGate(() => 2);
    expect(gate.tryAcquire('1.1.1.1')).toBe(true); // 1.1.1.1 = 1
    expect(gate.tryAcquire('1.1.1.1')).toBe(true); // 1.1.1.1 = 2
    expect(gate.tryAcquire('1.1.1.1')).toBe(false); // 超限
    expect(gate.tryAcquire('2.2.2.2')).toBe(true); // 独立计数 = 1
    expect(gate.active()).toBe(3);
    gate.release('1.1.1.1'); // 1.1.1.1 = 1
    expect(gate.tryAcquire('1.1.1.1')).toBe(true); // 1.1.1.1 = 2
    expect(gate.active()).toBe(3);
    gate.release('2.2.2.2');
    expect(gate.active()).toBe(2);
  });
});