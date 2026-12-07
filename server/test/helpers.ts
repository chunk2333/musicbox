/**
 * 测试基础设施：临时数据目录、multipart 构造、最小 zip 写入器、管理员会话助手。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppContext } from '../src/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = path.join(__dirname, 'fixtures');

export function fixturePath(name: string): string {
  return path.join(FIXTURES_DIR, name);
}

export function fixtureBuffer(name: string): Buffer {
  return fs.readFileSync(fixturePath(name));
}

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  home: string;
  cleanup: () => Promise<void>;
}

/** 创建带独立临时数据目录的应用实例（不监听端口，用 app.inject 测试） */
export async function createTestApp(opts: { fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> } = {}): Promise<TestApp> {
  const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'musicbox-test-'));
  const { app, ctx } = await buildApp({ home, skipWebDist: true, fetchImpl: opts.fetchImpl });
  return {
    app,
    ctx,
    home,
    cleanup: async () => {
      await app.close();
      await fs.promises.rm(home, { recursive: true, force: true });
    },
  };
}

export function extractCookie(setCookie: string | string[] | undefined): string {
  if (!setCookie) return '';
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return (first ?? '').split(';')[0] ?? '';
}

/** 完成管理员初始化设置并返回会话 cookie */
export async function setupAndLogin(app: FastifyInstance, password = 'test-pass-123'): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/admin/setup',
    payload: { password },
  });
  if (res.statusCode !== 200) {
    throw new Error(`setup failed: ${res.statusCode} ${res.body}`);
  }
  return extractCookie(res.headers['set-cookie']);
}

export const CSRF_HEADERS = { 'x-musicbox-csrf': '1' };

/** 构造 multipart/form-data 请求体 */
export function buildMultipart(
  files: Array<{ field: string; filename: string; data: Buffer; contentType?: string }>,
  fields: Array<{ field: string; value: string }> = [],
): { body: Buffer; contentType: string } {
  const boundary = `----musicbox-test-${Math.random().toString(36).slice(2)}`;
  const parts: Buffer[] = [];
  for (const f of fields) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"\r\n\r\n${f.value}\r\n`,
        'utf8',
      ),
    );
  }
  for (const file of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType ?? 'application/octet-stream'}\r\n\r\n`,
        'utf8',
      ),
    );
    parts.push(file.data);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ---------------------------------------------------------------------------
// 最小 zip 写入器（STORE 存储，无压缩）——用于构造测试 zip（含 zip-slip 攻击条目）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const b of buf) crc = CRC_TABLE[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function writeZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 名称标志
    local.writeUInt16LE(0, 8); // method = store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x2821, 12); // 固定日期
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x2821, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(0, 38); // external attrs = 0
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + entry.data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** 在临时目录铺一批扫描源文件 */
export async function makeScanSource(names: string[]): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'musicbox-scan-'));
  for (const name of names) {
    await fs.promises.copyFile(fixturePath(name), path.join(dir, name));
  }
  return dir;
}

export async function rmrf(p: string): Promise<void> {
  await fs.promises.rm(p, { recursive: true, force: true });
}