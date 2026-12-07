/**
 * 单元测试：文件名清洗、冲突加序号、曲库相对路径组装（设计文档 §6.1）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sanitizeName, uniqueFilePath, buildLibraryRelPath } from '../src/lib/filenames.js';

describe('sanitizeName', () => {
  it('替换非法字符', () => {
    expect(sanitizeName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
  });

  it('控制字符被替换', () => {
    expect(sanitizeName('bad\u0000name\u001F')).toBe('bad_name');
  });

  it('压缩空白并去首尾', () => {
    expect(sanitizeName('  很   多   空格  ')).toBe('很 多 空格');
  });

  it('去掉结尾的点与空格（Windows 兼容）', () => {
    expect(sanitizeName('name...   ')).toBe('name');
  });

  it('超长截断', () => {
    const long = '歌'.repeat(200);
    expect(sanitizeName(long, 120).length).toBeLessThanOrEqual(120);
  });

  it('空结果兜底为"未命名"', () => {
    expect(sanitizeName('...///')).toBe('未命名');
    expect(sanitizeName('')).toBe('未命名');
  });
});

describe('uniqueFilePath', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musicbox-fn-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('无冲突时使用原名', () => {
    const p = uniqueFilePath(dir, '01 - 歌名.mp3');
    expect(path.basename(p)).toBe('01 - 歌名.mp3');
  });

  it('同名冲突自动加序号且不覆盖', () => {
    const first = path.join(dir, '01 - 歌名.mp3');
    fs.writeFileSync(first, 'first');
    const second = uniqueFilePath(dir, '01 - 歌名.mp3');
    expect(path.basename(second)).toBe('01 - 歌名 (1).mp3');
    fs.writeFileSync(second, 'second');
    const third = uniqueFilePath(dir, '01 - 歌名.mp3');
    expect(path.basename(third)).toBe('01 - 歌名 (2).mp3');
    expect(fs.readFileSync(first, 'utf8')).toBe('first');
  });
});

describe('buildLibraryRelPath', () => {
  it('带曲目号：NN - 歌名', () => {
    const p = buildLibraryRelPath({
      artistFolder: '周杰伦',
      albumFolder: '范特西',
      trackNo: 1,
      title: '简单爱',
      ext: '.mp3',
    });
    expect(p).toBe(path.join('周杰伦', '范特西', '01 - 简单爱.mp3'));
  });

  it('曲目号补零到两位', () => {
    const p = buildLibraryRelPath({
      artistFolder: 'A',
      albumFolder: 'B',
      trackNo: 7,
      title: 'X',
      ext: '.flac',
    });
    expect(path.basename(p)).toBe('07 - X.flac');
  });

  it('无曲目号：仅歌名', () => {
    const p = buildLibraryRelPath({
      artistFolder: 'A',
      albumFolder: 'Single',
      trackNo: null,
      title: '散单',
      ext: '.mp3',
    });
    expect(path.basename(p)).toBe('散单.mp3');
  });

  it('标题中的非法字符被清洗', () => {
    const p = buildLibraryRelPath({
      artistFolder: 'A',
      albumFolder: 'B',
      trackNo: 2,
      title: 'a/b:c',
      ext: '.mp3',
    });
    expect(path.basename(p)).toBe('02 - a_b_c.mp3');
  });
});