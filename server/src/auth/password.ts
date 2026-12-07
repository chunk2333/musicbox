/**
 * 管理员密码（设计文档 §9.2）：单一密码，scrypt 哈希存储，timing-safe 校验。
 * 忘记密码：服务器本地执行 CLI（node dist/cli.js password <新密码>），不走在线找回。
 */
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  let saltBuf: Buffer;
  let expected: Buffer;
  try {
    saltBuf = Buffer.from(saltHex!, 'hex');
    expected = Buffer.from(hashHex!, 'hex');
  } catch {
    return false;
  }
  // 非法 hex（解析为空）或空材料一律拒绝
  if (saltBuf.length === 0 || expected.length === 0) return false;
  const actual = scryptSync(password, saltBuf, expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;

export function passwordIssue(password: string): string | null {
  if (typeof password !== 'string' || password.length === 0) return '密码不能为空';
  if (password.length < MIN_PASSWORD_LENGTH) return `密码至少 ${MIN_PASSWORD_LENGTH} 位`;
  if (password.length > MAX_PASSWORD_LENGTH) return `密码最多 ${MAX_PASSWORD_LENGTH} 位`;
  return null;
}