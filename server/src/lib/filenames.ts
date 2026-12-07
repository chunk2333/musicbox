/**
 * 曲库文件名/目录名清洗与冲突处理（设计文档 §6.1）：
 * 非法字符清洗、长度截断、同名冲突自动加序号、绝不覆盖已有文件。
 */
import fs from 'node:fs';
import path from 'node:path';

// Windows/POSIX 均不允许或不宜出现的字符
const ILLEGAL_CHARS = /[\\/:*?"<>|\u0000-\u001F]/g;

export function sanitizeName(name: string, maxLen = 120): string {
  let s = (name ?? '').normalize('NFKC').replace(ILLEGAL_CHARS, '_');
  s = s.replace(/\s+/g, ' ').trim();
  // 结尾的点、空格与下划线（Windows 兼容 + 控制字符替换残留）
  s = s.replace(/[_. ]+$/g, '');
  // 开头的点（隐藏文件）
  s = s.replace(/^\.+/, '');
  if (s.length > maxLen) {
    s = s.slice(0, maxLen).replace(/[_. ]+$/g, '');
  }
  if (!s) s = '未命名';
  return s;
}

/** 目录内同名文件自动加序号："歌名.flac" → "歌名 (1).flac" → "歌名 (2).flac" */
export function uniqueFilePath(dir: string, filename: string): string {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
    if (i > 10000) throw new Error('文件名冲突过多，无法生成唯一路径');
  }
  return candidate;
}

/** 组装曲库内相对路径：<歌手>/<专辑>/<NN - 歌名>.<ext> */
export function buildLibraryRelPath(opts: {
  artistFolder: string;
  albumFolder: string;
  trackNo: number | null;
  title: string;
  ext: string;
}): string {
  const { artistFolder, albumFolder, trackNo, title, ext } = opts;
  const safeTitle = sanitizeName(title, 100);
  const stem = trackNo && trackNo > 0 ? `${String(trackNo).padStart(2, '0')} - ${safeTitle}` : safeTitle;
  return path.join(artistFolder, albumFolder, `${stem}${ext}`);
}