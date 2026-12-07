/**
 * 单元测试：zip 安全解压（目录穿越防护、总量限制，设计文档 §9.5）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { extractZipSafe, isZipFile } from '../src/lib/zip.js';
import { writeZip, fixturePath, fixtureBuffer } from './helpers.js';

describe('isZipFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicbox-zip-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('识别合法 zip', async () => {
    const p = path.join(dir, 'a.zip');
    fs.writeFileSync(p, writeZip([{ name: 'x.txt', data: Buffer.from('hi') }]));
    expect(await isZipFile(p)).toBe(true);
  });

  it('拒绝非 zip 文件', async () => {
    const p = path.join(dir, 'b.zip');
    fs.writeFileSync(p, fixtureBuffer('jay_fantei_01.mp3'));
    expect(await isZipFile(p)).toBe(false);
  });
});

describe('extractZipSafe', () => {
  let dir: string;
  let dest: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicbox-zipx-'));
    dest = path.join(dir, 'out');
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('正常解压（含子目录结构）', async () => {
    const zipPath = path.join(dir, 'album.zip');
    fs.writeFileSync(
      zipPath,
      writeZip([
        { name: 'album/01 - a.mp3', data: fixtureBuffer('jay_fantei_01.mp3') },
        { name: 'album/02 - b.mp3', data: fixtureBuffer('jay_fantei_03.mp3') },
        { name: 'readme.txt', data: Buffer.from('note') },
      ]),
    );
    const result = await extractZipSafe(zipPath, dest);
    expect(result.files.length).toBe(3);
    expect(result.entries.every((e) => e.status === 'extracted')).toBe(true);
    // 保留内部目录结构
    const names = result.files.map((f) => path.relative(dest, f).split(path.sep).join('/'));
    expect(names).toContain('album/01 - a.mp3');
    expect(names).toContain('readme.txt');
  });

  it('zip-slip 攻击条目被阻止（../ 逃逸 → 整包拒绝）', async () => {
    const zipPath = path.join(dir, 'evil.zip');
    fs.writeFileSync(
      zipPath,
      writeZip([
        { name: '../evil-escape.mp3', data: fixtureBuffer('jay_fantei_01.mp3') },
        { name: 'ok/inside.mp3', data: fixtureBuffer('jay_fantei_03.mp3') },
      ]),
    );
    // yauzl 对不安全条目直接抛错（内建 zip-slip 防护）→ 整个解压失败，优于部分解压
    await expect(extractZipSafe(zipPath, dest)).rejects.toThrow();
    // 逃逸目标不存在
    expect(fs.existsSync(path.join(dir, 'evil-escape.mp3'))).toBe(false);
  });

  it('绝对路径条目被阻止', async () => {
    const zipPath = path.join(dir, 'abs.zip');
    fs.writeFileSync(
      zipPath,
      writeZip([{ name: '/tmp/evil-abs.mp3', data: fixtureBuffer('jay_fantei_01.mp3') }]),
    );
    await expect(extractZipSafe(zipPath, dest)).rejects.toThrow();
  });

  it('损坏的 zip 抛出错误', async () => {
    const zipPath = path.join(dir, 'bad.zip');
    fs.writeFileSync(zipPath, Buffer.from('this is not a zip at all'));
    await expect(extractZipSafe(zipPath, dest)).rejects.toThrow();
  });
});