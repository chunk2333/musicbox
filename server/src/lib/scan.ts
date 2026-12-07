/**
 * 目录扫描（设计文档 §6.1）：递归扫描配置目录，先预览后入库。
 * - 仅识别 MP3/FLAC 为可入库候选；已知音频扩展名（wav/m4a/ogg...）列为"不支持格式"；
 *   其余非音乐文件忽略。
 * - 增量：scan_cache 记录 size+mtime+hash，未变化且哈希已入库的文件跳过重新哈希。
 * - 扫描为复制语义：原目录文件保持不动。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import { nowIso } from '../db.js';
import type { ScanItem } from '../types.js';
import { hashFileSha256 } from './hash.js';
import { formatFromExtension, extractMetadata, readHead, sniffFormat } from './metadata.js';

/** 可入库的音乐格式（白名单，§4 决策 6） */
export const SUPPORTED_EXTS = new Set(['.mp3', '.flac']);

/** 已知但不支持的音频格式 → 预览中列为"不支持格式" */
export const KNOWN_AUDIO_EXTS = new Set([
  '.mp3', '.flac', '.wav', '.m4a', '.mp4', '.aac', '.ogg', '.oga', '.opus', '.wma',
  '.ape', '.dsf', '.dff', '.aiff', '.aif', '.aifc', '.alac', '.mka', '.tak', '.wv',
  '.mpc', '.shn', '.ofr', '.omg', '.m4b', '.3gp', '.webm',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'proc', 'sys', 'dev']);

export interface ScanOptions {
  /** 最多处理多少个文件（防御性上限） */
  maxFiles?: number;
  /** 跳过这些目录前缀（如曲库自身，避免重复扫描） */
  skipPrefixes?: string[];
}

async function* walkDir(dir: string, skipPrefixes: string[]): AsyncGenerator<string> {
  let entries: fs.Dirent[];
  try {
    const handle = await fs.promises.opendir(dir);
    entries = [];
    for await (const entry of handle) entries.push(entry);
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith('.')) continue; // 隐藏文件/目录
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (skipPrefixes.some((p) => full === p || full.startsWith(p + path.sep))) continue;
      yield* walkDir(full, skipPrefixes);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

export function assertReadableDir(dir: string): { ok: boolean; reason?: string } {
  if (!path.isAbsolute(dir)) return { ok: false, reason: `必须是绝对路径：${dir}` };
  try {
    const st = fs.statSync(dir);
    if (!st.isDirectory()) return { ok: false, reason: `不是目录：${dir}` };
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.X_OK);
    return { ok: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { ok: false, reason: `目录不存在：${dir}` };
    if (code === 'EACCES' || code === 'EPERM') return { ok: false, reason: `目录不可读（运行账户无权限）：${dir}` };
    return { ok: false, reason: `无法访问：${dir}` };
  }
}

interface CacheRow {
  size_bytes: number;
  mtime_ms: number;
  file_hash: string | null;
}

/**
 * 生成扫描预览（不入库）。
 */
export async function buildScanPreview(
  db: Db,
  dirs: string[],
  opts: ScanOptions = {},
): Promise<ScanItem[]> {
  const maxFiles = opts.maxFiles ?? 20000;
  const skipPrefixes = opts.skipPrefixes ?? [];
  const items: ScanItem[] = [];
  const seenPaths = new Set<string>();
  let count = 0;

  for (const dir of dirs) {
    for await (const file of walkDir(dir, skipPrefixes)) {
      if (count >= maxFiles) break;
      const ext = path.extname(file).toLowerCase();
      if (!KNOWN_AUDIO_EXTS.has(ext)) continue; // 非音乐文件忽略
      if (seenPaths.has(file)) continue;
      seenPaths.add(file);
      count += 1;

      if (!SUPPORTED_EXTS.has(ext)) {
        items.push({
          path: file,
          sizeBytes: 0,
          status: 'unsupported',
          reason: `不支持的音频格式 ${ext}（仅支持 MP3/FLAC）`,
        });
        continue;
      }

      let st: fs.Stats;
      try {
        st = await fs.promises.stat(file);
      } catch (err) {
        items.push({ path: file, sizeBytes: 0, status: 'error', reason: `无法读取：${(err as Error).message}` });
        continue;
      }

      // 增量扫描：size+mtime 未变且已有缓存哈希 → 不重新哈希
      const cached = db.prepare('SELECT size_bytes, mtime_ms, file_hash FROM scan_cache WHERE path = ?').get(file) as
        | CacheRow
        | undefined;
      let hash: string | null = cached?.file_hash ?? null;
      if (!cached || cached.size_bytes !== st.size || Math.abs(cached.mtime_ms - st.mtimeMs) > 1) {
        try {
          hash = await hashFileSha256(file);
        } catch (err) {
          items.push({ path: file, sizeBytes: st.size, status: 'error', reason: `哈希失败：${(err as Error).message}` });
          continue;
        }
        db.prepare(
          `INSERT INTO scan_cache (path, size_bytes, mtime_ms, file_hash, seen_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(path) DO UPDATE SET size_bytes = excluded.size_bytes, mtime_ms = excluded.mtime_ms,
             file_hash = excluded.file_hash, seen_at = excluded.seen_at`,
        ).run(file, st.size, st.mtimeMs, hash, nowIso());
      }

      // magic bytes 校验
      const head = await readHead(file, 4).catch(() => Buffer.alloc(0));
      const sniffed = sniffFormat(head);
      if (!sniffed) {
        items.push({ path: file, sizeBytes: st.size, status: 'error', reason: '文件头校验失败（可能已损坏）' });
        continue;
      }

      // 哈希去重判定
      const dup = db.prepare('SELECT id, title FROM tracks WHERE file_hash = ?').get(hash) as
        | { id: number; title: string | null }
        | undefined;
      if (dup) {
        items.push({
          path: file,
          sizeBytes: st.size,
          status: 'duplicate',
          reason: `曲库已存在：${dup.title ?? path.basename(file)}`,
          hash: hash ?? undefined,
          existingTrackId: Number(dup.id),
        });
        continue;
      }

      // 尝试读取元数据用于预览展示（失败不阻塞，入库时再正式处理）
      let preview: Partial<ScanItem> = {};
      try {
        const meta = await extractMetadata(file, sniffed);
        preview = { title: meta.title, artist: meta.artist, album: meta.album, format: sniffed ?? undefined };
      } catch {
        // 元数据读取失败的文件仍可入库（用文件名兜底），预览仅不展示标签
      }

      items.push({ path: file, sizeBytes: st.size, status: 'new', hash: hash ?? undefined, ...preview });
    }
  }

  return items;
}

export function summarizeScan(items: ScanItem[]): ScanPreviewSummary {
  const summary = { total: items.length, new: 0, duplicate: 0, unsupported: 0, error: 0 };
  for (const item of items) summary[item.status] += 1;
  return summary;
}

export interface ScanPreviewSummary {
  total: number;
  new: number;
  duplicate: number;
  unsupported: number;
  error: number;
}