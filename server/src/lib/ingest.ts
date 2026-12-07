/**
 * 入库管道（设计文档 §6.1）：上传与扫描共用的核心逻辑。
 *
 * 流程：格式校验（扩展名 + magic bytes）→ SHA-256 哈希去重 → 磁盘预检 →
 * 读取元数据/封面 → 解析/归并歌手与专辑（规范化精确匹配）→ 复制进曲库标准目录 →
 * 写数据库 → 清理。失败不留半成品。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import { nowIso, transaction } from '../db.js';
import type { BootstrapConfig } from '../config.js';
import type { IngestResult, TrackFormat } from '../types.js';
import { formatFromExtension, extractMetadata, readHead, sniffFormat, statFile } from './metadata.js';
import { sanitizeName, uniqueFilePath, buildLibraryRelPath } from './filenames.js';
import { hashFileSha256, randomId } from './hash.js';
import { normalizeName, albumNormKey, artistNormKey } from './normalize.js';
import { getLogger } from '../logger.js';

export const UNKNOWN_ARTIST = '未知歌手';
export const UNKNOWN_ALBUM = '未知专辑';
export const SINGLE_FOLDER = 'Single';

/** 磁盘空间预检（§10：不足则失败并提示） */
export async function checkDiskSpace(dir: string, requiredBytes: number): Promise<{ ok: boolean; freeBytes: number }> {
  try {
    const st = await fs.promises.statfs(dir);
    const freeBytes = Number(st.bavail) * Number(st.bsize);
    return { ok: freeBytes >= requiredBytes, freeBytes };
  } catch {
    return { ok: true, freeBytes: Number.POSITIVE_INFINITY };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '未知';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// ---------------------------------------------------------------------------
// 歌手/专辑归并（规范化精确匹配，§6.1 用户已确认规则）
// ---------------------------------------------------------------------------

export function findArtistByName(db: Db, name: string): { id: number; name: string } | null {
  const row = db.prepare('SELECT id, name FROM artists WHERE norm_key = ?').get(artistNormKey(name)) as
    | { id: number; name: string }
    | undefined;
  return row ? { id: Number(row.id), name: row.name } : null;
}

export function createArtist(db: Db, name: string): { id: number; name: string } {
  const trimmed = name.trim();
  const existing = findArtistByName(db, trimmed);
  if (existing) return existing;
  const info = db
    .prepare('INSERT INTO artists (name, sort_name, norm_key, created_at) VALUES (?, ?, ?, ?)')
    .run(trimmed, normalizeName(trimmed) || trimmed.toLowerCase(), artistNormKey(trimmed), nowIso());
  return { id: Number(info.lastInsertRowid), name: trimmed };
}

export function resolveArtist(db: Db, name: string | null | undefined): { id: number; name: string } | null {
  if (!name || !name.trim()) return null;
  return findArtistByName(db, name) ?? createArtist(db, name);
}

export function findAlbumByKey(db: Db, title: string, artistName: string | null): { id: number; title: string } | null {
  const row = db
    .prepare('SELECT id, title FROM albums WHERE norm_key = ?')
    .get(albumNormKey(title, artistName)) as { id: number; title: string } | undefined;
  return row ? { id: Number(row.id), title: row.title } : null;
}

export function createAlbum(
  db: Db,
  opts: { title: string; artistId: number | null; artistName: string | null; year?: number | null },
): { id: number; title: string } {
  const existing = findAlbumByKey(db, opts.title, opts.artistName);
  if (existing) return existing;
  const info = db
    .prepare(
      'INSERT INTO albums (title, artist_id, year, norm_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      opts.title.trim(),
      opts.artistId,
      opts.year ?? null,
      albumNormKey(opts.title, opts.artistName),
      nowIso(),
      nowIso(),
    );
  return { id: Number(info.lastInsertRowid), title: opts.title.trim() };
}

export function resolveAlbum(
  db: Db,
  opts: { title: string | null | undefined; artistId: number | null; artistName: string | null; year?: number | null },
): { id: number; title: string } | null {
  if (!opts.title || !opts.title.trim()) return null;
  return createAlbum(db, {
    title: opts.title,
    artistId: opts.artistId,
    artistName: opts.artistName,
    year: opts.year,
  });
}

// ---------------------------------------------------------------------------
// 入库主流程
// ---------------------------------------------------------------------------

export interface IngestFileOptions {
  /** 原始路径/文件名（备查，§7.1 original_path/original_filename） */
  originalPath?: string | null;
  originalFilename?: string | null;
  /** 磁盘预检所需字节数（上传场景传 2× 文件大小） */
  diskReserveBytes?: number;
}

export class IngestService {
  constructor(
    private readonly db: Db,
    private readonly cfg: BootstrapConfig,
  ) {}

  /**
   * 入库单个文件（srcPath 为已落盘的暂存/扫描源文件）。
   * 扫描场景：srcPath 是源目录文件，直接复制进曲库（复制语义，原文件不动）。
   * 上传场景：srcPath 是暂存文件，入库后由调用方清理暂存。
   */
  async ingestFile(srcPath: string, opts: IngestFileOptions = {}): Promise<IngestResult> {
    const logger = getLogger();
    const filename = opts.originalFilename ?? path.basename(srcPath);

    // 1. 扩展名校验（仅 MP3/FLAC，§4 决策 6）
    const extFormat = formatFromExtension(filename);
    if (!extFormat) {
      return { status: 'rejected', code: 'unsupported_format', reason: `不支持的格式（仅支持 MP3/FLAC）：${filename}` };
    }

    // 2. magic bytes 双重校验（§9.5）
    const stat = await statFile(srcPath);
    if (!stat) {
      return { status: 'failed', code: 'io_error', reason: '文件不存在或不可读' };
    }
    if (stat.size === 0) {
      return { status: 'rejected', code: 'empty_file', reason: '文件为空' };
    }
    const head = await readHead(srcPath, 4);
    const sniffed = sniffFormat(head);
    if (!sniffed) {
      return { status: 'rejected', code: 'magic_mismatch', reason: '无法识别的音频格式（文件头校验失败，可能已损坏）' };
    }
    if (sniffed !== extFormat) {
      return {
        status: 'rejected',
        code: 'magic_mismatch',
        reason: `文件内容与扩展名不符（扩展名 .${extFormat}，实际为 .${sniffed}），可能已损坏`,
      };
    }

    // 3. 磁盘空间预检（§10：需要约 2× 文件大小）
    const reserve = opts.diskReserveBytes ?? stat.size;
    const disk = await checkDiskSpace(this.cfg.libraryDir, reserve);
    if (!disk.ok) {
      return {
        status: 'failed',
        code: 'disk_full',
        reason: `磁盘空间不足：需要约 ${formatBytes(reserve)}，剩余 ${formatBytes(disk.freeBytes)}`,
      };
    }

    // 4. SHA-256 哈希去重（§6.1：命中已有曲目不重复入库）
    let fileHash: string;
    try {
      fileHash = await hashFileSha256(srcPath);
    } catch (err) {
      return { status: 'failed', code: 'io_error', reason: `读取文件失败：${(err as Error).message}` };
    }
    const dupRow = this.db.prepare('SELECT id, title FROM tracks WHERE file_hash = ?').get(fileHash) as
      | { id: number; title: string | null }
      | undefined;
    if (dupRow) {
      return {
        status: 'duplicate',
        code: 'duplicate_hash',
        reason: `曲库已存在（内容重复）：${dupRow.title ?? filename}`,
        trackId: Number(dupRow.id),
      };
    }

    // 5. 元数据提取（§6.2 第一层）
    let meta;
    try {
      meta = await extractMetadata(srcPath, extFormat);
    } catch (err) {
      return { status: 'failed', code: 'parse_error', reason: `元数据读取失败（文件可能损坏）：${(err as Error).message}` };
    }

    // 6. 归并歌手/专辑 + 复制进曲库 + 写库（一个事务内完成数据库部分）
    const artistName = meta.artist;
    const albumTitle = meta.album;
    const titleForFile = meta.title ?? path.parse(filename).name;
    const artistFolder = artistName ? sanitizeName(artistName) : UNKNOWN_ARTIST;
    const albumFolder = albumTitle ? sanitizeName(albumTitle) : SINGLE_FOLDER;
    const relPath = buildLibraryRelPath({
      artistFolder,
      albumFolder,
      trackNo: meta.trackNo,
      title: titleForFile,
      ext: `.${extFormat}`,
    });

    const destAbs = path.join(this.cfg.libraryDir, relPath);
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    const finalDest = uniqueFilePath(path.dirname(destAbs), path.basename(destAbs));

    try {
      await fs.promises.copyFile(srcPath, finalDest);
      // 复制完整性校验
      const destStat = await fs.promises.stat(finalDest);
      if (destStat.size !== stat.size) {
        await fs.promises.unlink(finalDest).catch(() => undefined);
        return { status: 'failed', code: 'copy_failed', reason: '复制后文件大小不一致，已回滚' };
      }

      const result = transaction(this.db, () => {
        const artist = artistName ? resolveArtist(this.db, artistName) : null;
        const album = resolveAlbum(this.db, {
          title: albumTitle,
          artistId: artist?.id ?? null,
          artistName: artist?.name ?? artistName ?? null,
          year: meta.year,
        });

        // 封面：提取后存为平台管理的封面文件（§6.2）
        let coverPath: string | null = null;
        if (meta.cover) {
          coverPath = path.join(
            this.cfg.coversDir,
            `cover-${randomId(8)}${meta.cover.ext}`,
          );
          fs.writeFileSync(coverPath, meta.cover.data);
        }

        // 内嵌歌词：保存为文件（§6.2 歌词仅来自内嵌或手动上传）
        let lyricPath: string | null = null;
        let lyricSource: 'embedded' | null = null;
        if (meta.lyrics) {
          lyricPath = path.join(this.cfg.lyricsDir, `lyric-${randomId(8)}.lrc`);
          fs.writeFileSync(lyricPath, meta.lyrics, 'utf8');
          lyricSource = 'embedded';
        }

        // 缺失元数据 → 待完善（§6.2 缺失显示约定）
        const playStatus = !meta.title || !meta.artist || !meta.album ? 'pending_review' : 'ok';

        const info = this.db
          .prepare(
            `INSERT INTO tracks (
              file_hash, library_path, original_filename, original_path,
              title, artist_id, album_id, track_no, disc_no, credits,
              duration_ms, format, sample_rate, bits_per_sample, bitrate,
              size_bytes, cover_path, lyric_source, lyric_path, play_status,
              created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            fileHash,
            path.relative(this.cfg.libraryDir, finalDest),
            filename,
            opts.originalPath ?? null,
            meta.title,
            artist?.id ?? null,
            album?.id ?? null,
            meta.trackNo,
            meta.discNo,
            meta.credits,
            meta.durationMs,
            extFormat,
            meta.sampleRate,
            meta.bitsPerSample,
            meta.bitrate,
            stat.size,
            coverPath,
            lyricSource,
            lyricPath,
            playStatus,
            nowIso(),
            nowIso(),
          );
        return {
          trackId: Number(info.lastInsertRowid),
          playStatus,
          title: meta.title ?? titleForFile,
        };
      });

      logger.info(
        { audit: true, action: 'track.import', trackId: result.trackId, file: filename, title: result.title },
        `audit:track.import ${result.trackId} ${filename}`,
      );

      return {
        status: 'imported',
        trackId: result.trackId,
        libraryPath: path.relative(this.cfg.libraryDir, finalDest),
        title: result.title,
      };
    } catch (err) {
      // 复制入库中途失败：删除半成品（§10）
      await fs.promises.unlink(finalDest).catch(() => undefined);
      logger.error({ err, file: filename }, 'ingest failed');
      return { status: 'failed', code: 'copy_failed', reason: `入库失败：${(err as Error).message}` };
    }
  }
}

/** 重算 play_status（编辑/删除关联后使用）：文件在 → 元数据齐为 ok，否则 pending_review */
export function recomputePlayStatus(db: Db, trackId: number): void {
  const row = db
    .prepare('SELECT title, artist_id, album_id, play_status, library_path FROM tracks WHERE id = ?')
    .get(trackId) as
    | { title: string | null; artist_id: number | null; album_id: number | null; play_status: string; library_path: string }
    | undefined;
  if (!row) return;
  if (row.play_status === 'missing_file') return; // 缺失状态由一致性检查维护
  const next = !row.title || !row.artist_id || !row.album_id ? 'pending_review' : 'ok';
  if (next !== row.play_status) {
    db.prepare('UPDATE tracks SET play_status = ?, updated_at = ? WHERE id = ?').run(next, nowIso(), trackId);
  }
}