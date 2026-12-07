/**
 * 曲库管理（设计文档 §6.4 第 5 项）：
 * 歌曲/专辑/歌手三级浏览与编辑；编辑范围 = 字段编辑 + 单曲改归属 +
 * 封面上传/更换 + 歌词上传/粘贴；"待完善"过滤视图；删除歌曲（二次确认由前端承担）。
 * 不含专辑/歌手合并工具（用户已确认）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../app.js';
import { badRequest, conflict, notFound, payloadTooLarge } from '../errors.js';
import { nowIso, transaction } from '../db.js';
import { getSettings } from '../settings.js';
import { logAudit } from '../logger.js';
import { randomId } from '../lib/hash.js';
import { recomputePlayStatus, resolveArtist, createAlbum } from '../lib/ingest.js';
import { albumNormKey, artistNormKey, normalizeName } from '../lib/normalize.js';
import { sanitizeName } from '../lib/filenames.js';
import {
  ALBUM_SELECT,
  ARTIST_SELECT,
  TRACK_SELECT,
  artistHasCover,
  rowToAlbumDto,
  rowToArtistDto,
  rowToTrackDto,
  type AlbumRow,
  type ArtistRow,
  type TrackRow,
} from './mappers.js';
import type { ArtistDto, TrackDto } from '../types.js';

// ---------------------------------------------------------------------------
// 图片上传助手（封面）：magic bytes 校验 + 大小限制（§9.5）
// ---------------------------------------------------------------------------
const MAX_COVER_BYTES = 10 * 1024 * 1024;

interface ImagePart {
  buf: Buffer;
  ext: string;
}

async function readImagePart(req: FastifyRequest, _field?: string): Promise<ImagePart> {
  // @fastify/multipart：取第一个文件分片（前端统一用字段名 cover/file 上传）
  let part: Awaited<ReturnType<FastifyRequest['file']>>;
  try {
    part = await req.file();
  } catch {
    part = undefined;
  }
  if (!part) throw badRequest('缺少图片文件', 'no_file');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of part.file) {
    size += (chunk as Buffer).length;
    if (size > MAX_COVER_BYTES) {
      throw payloadTooLarge(`封面图片超过上限 ${MAX_COVER_BYTES / 1024 / 1024}MB`, 'cover_too_large');
    }
    chunks.push(chunk as Buffer);
  }
  const buf = Buffer.concat(chunks);
  if (buf.length < 12) throw badRequest('图片文件无效', 'invalid_image');
  let ext = '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = '.jpg';
  else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ext = '.png';
  else if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = '.webp';
  else if (buf.subarray(0, 6).toString('latin1').startsWith('GIF8')) ext = '.gif';
  if (!ext) throw badRequest('仅支持 JPEG/PNG/WebP/GIF 图片', 'unsupported_image');
  return { buf, ext };
}

function saveCoverFile(ctx: AppContext, buf: Buffer, ext: string): string {
  const outPath = path.join(ctx.cfg.coversDir, `cover-${randomId(8)}${ext}`);
  fs.writeFileSync(outPath, buf);
  return outPath;
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

export async function adminLibraryRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  // ---------------- 歌曲 ----------------
  app.get('/tracks', async (req) => {
    const q = req.query as Record<string, unknown>;
    const filter = String(q.filter ?? 'all');
    const search = String(q.q ?? '').trim();
    const limitRaw = Number(q.limit ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 500) : 100;
    const offsetRaw = Number(q.offset ?? 0);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
    const orderRaw = String(q.order ?? 'asc').toLowerCase();
    const dir = orderRaw === 'desc' ? 'DESC' : 'ASC';
    const sortKey = String(q.sort ?? 'created');
    const sorts: Record<string, string> = {
      created: 't.created_at',
      title: 'COALESCE(t.title, t.original_filename)',
      artist: 'CASE WHEN a.name IS NULL THEN 1 ELSE 0 END, a.name',
      album: 'CASE WHEN al.title IS NULL THEN 1 ELSE 0 END, al.title',
      duration: 't.duration_ms',
      size: 't.size_bytes',
    };
    const orderBy = sorts[sortKey] ?? sorts['created']!;

    const conditions: string[] = [];
    const params: (string | number | null)[] = [];
    if (filter === 'pending') conditions.push("t.play_status = 'pending_review'");
    else if (filter === 'missing') conditions.push("t.play_status = 'missing_file'");
    else if (filter === 'no_cover') conditions.push('t.cover_path IS NULL');
    else if (filter === 'no_lyrics') conditions.push('t.lyric_path IS NULL');
    if (search) {
      conditions.push(
        "(COALESCE(t.title, t.original_filename) LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\' OR al.title LIKE ? ESCAPE '\\')",
      );
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = Number(
      (db.prepare(`SELECT COUNT(*) AS c FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id ${where}`).get(...params) as { c: number }).c,
    );
    const rows = db
      .prepare(`${TRACK_SELECT} ${where} ORDER BY ${orderBy} ${dir}, t.id ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as TrackRow[];
    return { items: rows.map(rowToTrackDto), total, limit, offset, filter };
  });

  app.get<{ Params: { id: string } }>('/tracks/:id', async (req) => {
    const id = Number(req.params.id);
    const row = db.prepare(`${TRACK_SELECT} WHERE t.id = ?`).get(id) as TrackRow | undefined;
    if (!row) throw notFound('曲目不存在');
    return rowToTrackDto(row);
  });

  interface PatchTrackBody {
    title?: string | null;
    trackNo?: number | null;
    discNo?: number | null;
    credits?: string | null;
    artist?: { action?: string; id?: number; name?: string };
    album?: { action?: string; id?: number; title?: string; year?: number };
  }

  // 字段编辑 + 单曲改归属（§6.4：不含合并工具）
  app.patch<{ Params: { id: string }; Body: PatchTrackBody }>('/tracks/:id', async (req) => {
    const id = Number(req.params.id);
    const track = db.prepare('SELECT * FROM tracks WHERE id = ?').get(id) as TrackRow | undefined;
    if (!track) throw notFound('曲目不存在');
    const body = req.body ?? {};

    transaction(db, () => {
      // 歌手变更
      if (body.artist) {
        const action = body.artist.action ?? 'keep';
        if (action === 'clear') {
          db.prepare('UPDATE tracks SET artist_id = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
        } else if (action === 'create') {
          const name = (body.artist.name ?? '').trim();
          if (!name) throw badRequest('新建歌手需要填写名称', 'invalid_artist');
          const artist = resolveArtist(db, name);
          if (!artist) throw badRequest('歌手创建失败', 'artist_create_failed');
          db.prepare('UPDATE tracks SET artist_id = ?, updated_at = ? WHERE id = ?').run(artist.id, nowIso(), id);
        } else if (action === 'set') {
          const artistId = Number(body.artist.id);
          const exists = db.prepare('SELECT id FROM artists WHERE id = ?').get(artistId);
          if (!exists) throw badRequest('指定的歌手不存在', 'artist_not_found');
          db.prepare('UPDATE tracks SET artist_id = ?, updated_at = ? WHERE id = ?').run(artistId, nowIso(), id);
        }
      }

      // 专辑变更
      if (body.album) {
        const action = body.album.action ?? 'keep';
        if (action === 'clear') {
          db.prepare('UPDATE tracks SET album_id = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
        } else if (action === 'create') {
          const title = (body.album.title ?? '').trim();
          if (!title) throw badRequest('新建专辑需要填写名称', 'invalid_album');
          const cur = db.prepare('SELECT artist_id FROM tracks WHERE id = ?').get(id) as { artist_id: number | null };
          let artistName: string | null = null;
          if (cur.artist_id) {
            const a = db.prepare('SELECT name FROM artists WHERE id = ?').get(cur.artist_id) as { name: string } | undefined;
            artistName = a?.name ?? null;
          }
          const album = createAlbum(db, {
            title,
            artistId: cur.artist_id,
            artistName,
            year: typeof body.album.year === 'number' ? body.album.year : null,
          });
          db.prepare('UPDATE tracks SET album_id = ?, updated_at = ? WHERE id = ?').run(album.id, nowIso(), id);
        } else if (action === 'set') {
          const albumId = Number(body.album.id);
          const exists = db.prepare('SELECT id FROM albums WHERE id = ?').get(albumId);
          if (!exists) throw badRequest('指定的专辑不存在', 'album_not_found');
          db.prepare('UPDATE tracks SET album_id = ?, updated_at = ? WHERE id = ?').run(albumId, nowIso(), id);
        }
      }

      // 普通字段
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (body.title !== undefined) {
        sets.push('title = ?');
        params.push(typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null);
      }
      if (body.trackNo !== undefined) {
        sets.push('track_no = ?');
        params.push(body.trackNo === null ? null : Math.trunc(Number(body.trackNo)) || null);
      }
      if (body.discNo !== undefined) {
        sets.push('disc_no = ?');
        params.push(body.discNo === null ? null : Math.trunc(Number(body.discNo)) || null);
      }
      if (body.credits !== undefined) {
        sets.push('credits = ?');
        params.push(body.credits);
      }
      if (sets.length) {
        sets.push('updated_at = ?');
        params.push(nowIso(), id);
        db.prepare(`UPDATE tracks SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      }
      recomputePlayStatus(db, id);
    });

    logAudit(ctx.logger, 'track.update', { trackId: id, fields: Object.keys(body) });
    const row = db.prepare(`${TRACK_SELECT} WHERE t.id = ?`).get(id) as TrackRow;
    return rowToTrackDto(row);
  });

  // 删除歌曲：删数据库行 + 删磁盘文件/封面/歌词（§7.1，事务内记录日志）
  app.delete<{ Params: { id: string } }>('/tracks/:id', async (req) => {
    const id = Number(req.params.id);
    const track = db.prepare('SELECT * FROM tracks WHERE id = ?').get(id) as TrackRow | undefined;
    if (!track) throw notFound('曲目不存在');

    const libraryAbs = path.join(ctx.cfg.libraryDir, track.library_path);
    transaction(db, () => {
      db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
      // 若该封面被用作专辑封面，解除引用
      if (track.cover_path) {
        db.prepare('UPDATE albums SET cover_path = NULL, updated_at = ? WHERE cover_path = ?').run(nowIso(), track.cover_path);
      }
    });

    // 磁盘清理（best-effort，失败记日志不阻塞）
    const removalErrors: string[] = [];
    for (const p of [libraryAbs, track.cover_path, track.lyric_path]) {
      if (!p) continue;
      try {
        if (p.startsWith(ctx.cfg.dataDir) || p.startsWith(ctx.cfg.home)) {
          fs.unlinkSync(p);
        } else {
          removalErrors.push(`跳过非管理目录文件：${p}`);
        }
      } catch (err) {
        removalErrors.push(`${p}: ${(err as Error).message}`);
      }
    }
    logAudit(ctx.logger, 'track.delete', { trackId: id, title: track.title, removalErrors });
    return { ok: true, removalErrors };
  });

  // 封面上传/更换
  app.post<{ Params: { id: string } }>('/tracks/:id/cover', async (req) => {
    const id = Number(req.params.id);
    const track = db.prepare('SELECT cover_path FROM tracks WHERE id = ?').get(id) as { cover_path: string | null } | undefined;
    if (!track) throw notFound('曲目不存在');
    const { buf, ext } = await readImagePart(req);
    const coverPath = saveCoverFile(ctx, buf, ext);
    db.prepare('UPDATE tracks SET cover_path = ?, updated_at = ? WHERE id = ?').run(coverPath, nowIso(), id);
    recomputePlayStatus(db, id);
    if (track.cover_path && track.cover_path !== coverPath) {
      fs.promises.unlink(track.cover_path).catch(() => undefined);
    }
    logAudit(ctx.logger, 'track.cover_uploaded', { trackId: id });
    return { ok: true, coverUrl: `/api/public/cover/track/${id}` };
  });

  // 歌词上传/粘贴（§6.2：歌词仅来自内嵌或管理员手动上传）
  app.put<{ Params: { id: string }; Body: { content?: string; clear?: boolean } }>('/tracks/:id/lyrics', async (req) => {
    const id = Number(req.params.id);
    const track = db.prepare('SELECT lyric_path FROM tracks WHERE id = ?').get(id) as { lyric_path: string | null } | undefined;
    if (!track) throw notFound('曲目不存在');
    const body = req.body ?? {};
    if (body.clear) {
      if (track.lyric_path) fs.promises.unlink(track.lyric_path).catch(() => undefined);
      db.prepare('UPDATE tracks SET lyric_path = NULL, lyric_source = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
      logAudit(ctx.logger, 'track.lyrics_cleared', { trackId: id });
      return { ok: true };
    }
    const content = body.content;
    if (typeof content !== 'string' || !content.trim()) throw badRequest('歌词内容不能为空', 'invalid_lyrics');
    if (content.length > 1024 * 1024) throw badRequest('歌词内容过大（上限 1MB）', 'lyrics_too_large');
    const lyricPath = path.join(ctx.cfg.lyricsDir, `lyric-track-${id}.lrc`);
    fs.writeFileSync(lyricPath, content, 'utf8');
    db.prepare("UPDATE tracks SET lyric_path = ?, lyric_source = 'manual', updated_at = ? WHERE id = ?").run(lyricPath, nowIso(), id);
    if (track.lyric_path && track.lyric_path !== lyricPath) {
      fs.promises.unlink(track.lyric_path).catch(() => undefined);
    }
    logAudit(ctx.logger, 'track.lyrics_uploaded', { trackId: id });
    return { ok: true };
  });

  // ---------------- 专辑 ----------------
  app.get('/albums', async (req) => {
    const q = req.query as Record<string, unknown>;
    const search = String(q.q ?? '').trim();
    const limitRaw = Number(q.limit ?? 200);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 500) : 200;
    const offsetRaw = Number(q.offset ?? 0);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
    const where = search ? "WHERE al.title LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\'" : '';
    const params: (string | number | null)[] = [];
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like);
    }
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM albums al LEFT JOIN artists a ON a.id = al.artist_id ${where}`).get(...params) as { c: number }).c);
    const rows = db.prepare(`${ALBUM_SELECT} ${where} ORDER BY al.title LIMIT ? OFFSET ?`).all(...params, limit, offset) as AlbumRow[];
    return { items: rows.map(rowToAlbumDto), total, limit, offset };
  });

  app.patch<{ Params: { id: string }; Body: { title?: string; year?: number | null } }>('/albums/:id', async (req) => {
    const id = Number(req.params.id);
    const album = db.prepare('SELECT * FROM albums WHERE id = ?').get(id) as AlbumRow | undefined;
    if (!album) throw notFound('专辑不存在');
    const body = req.body ?? {};
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    let newTitle = album.title;
    if (body.title !== undefined) {
      const t = String(body.title).trim();
      if (!t) throw badRequest('专辑标题不能为空', 'invalid_title');
      newTitle = t;
      sets.push('title = ?');
      params.push(t);
      // 重算规范化同一性键
      const artistName = album.artist_id
        ? ((db.prepare('SELECT name FROM artists WHERE id = ?').get(album.artist_id) as { name: string } | undefined)?.name ?? null)
        : null;
      sets.push('norm_key = ?');
      params.push(albumNormKey(t, artistName));
    }
    if (body.year !== undefined) {
      sets.push('year = ?');
      params.push(body.year === null ? null : Math.trunc(Number(body.year)) || null);
    }
    if (!sets.length) throw badRequest('没有可更新的字段', 'nothing_to_update');
    sets.push('updated_at = ?');
    params.push(nowIso(), id);
    try {
      db.prepare(`UPDATE albums SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    } catch (err) {
      if (String((err as Error).message).includes('UNIQUE')) {
        throw conflict('已存在规范化后相同的专辑（同一性判定：专辑名+歌手）', 'duplicate_album');
      }
      throw err;
    }
    logAudit(ctx.logger, 'album.update', { albumId: id, fields: Object.keys(body) });
    const row = db.prepare(`${ALBUM_SELECT} WHERE al.id = ?`).get(id) as AlbumRow;
    return rowToAlbumDto(row);
  });

  app.post<{ Params: { id: string } }>('/albums/:id/cover', async (req) => {
    const id = Number(req.params.id);
    const album = db.prepare('SELECT cover_path FROM albums WHERE id = ?').get(id) as { cover_path: string | null } | undefined;
    if (!album) throw notFound('专辑不存在');
    const { buf, ext } = await readImagePart(req);
    const coverPath = saveCoverFile(ctx, buf, ext);
    db.prepare('UPDATE albums SET cover_path = ?, updated_at = ? WHERE id = ?').run(coverPath, nowIso(), id);
    if (album.cover_path && album.cover_path !== coverPath) {
      fs.promises.unlink(album.cover_path).catch(() => undefined);
    }
    logAudit(ctx.logger, 'album.cover_uploaded', { albumId: id });
    return { ok: true, coverUrl: `/api/public/cover/album/${id}` };
  });

  // ---------------- 歌手 ----------------
  app.get('/artists', async (req) => {
    const q = req.query as Record<string, unknown>;
    const search = String(q.q ?? '').trim();
    const limitRaw = Number(q.limit ?? 200);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 500) : 200;
    const offsetRaw = Number(q.offset ?? 0);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
    const where = search ? "WHERE ar.name LIKE ? ESCAPE '\\'" : '';
    const params: (string | number | null)[] = [];
    if (search) params.push(`%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const total = Number((db.prepare(`SELECT COUNT(*) AS c FROM artists ar ${where}`).get(...params) as { c: number }).c);
    const rows = db.prepare(`${ARTIST_SELECT} ${where} ORDER BY ar.sort_name LIMIT ? OFFSET ?`).all(...params, limit, offset) as ArtistRow[];
    return {
      items: rows.map((r) => ({ ...rowToArtistDto(r), hasCover: artistHasCover(r) })),
      total,
      limit,
      offset,
    };
  });

  // 新建歌手（供"单曲改归属"对话框使用；非合并工具）
  app.post<{ Body: { name?: string } }>('/artists', async (req) => {
    const name = String(req.body?.name ?? '').trim();
    if (!name) throw badRequest('歌手名称不能为空', 'invalid_name');
    if (name.length > 200) throw badRequest('歌手名称过长', 'invalid_name');
    const artist = resolveArtist(db, name);
    if (!artist) throw badRequest('歌手创建失败', 'artist_create_failed');
    logAudit(ctx.logger, 'artist.ensure', { artistId: artist.id, name });
    return { id: artist.id, name: artist.name };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string } }>('/artists/:id', async (req) => {
    const id = Number(req.params.id);
    const artist = db.prepare('SELECT * FROM artists WHERE id = ?').get(id) as { id: number; name: string } | undefined;
    if (!artist) throw notFound('歌手不存在');
    const name = String(req.body?.name ?? '').trim();
    if (!name) throw badRequest('歌手名称不能为空', 'invalid_name');
    if (name.length > 200) throw badRequest('歌手名称过长', 'invalid_name');
    try {
      db.prepare('UPDATE artists SET name = ?, sort_name = ?, norm_key = ? WHERE id = ?').run(
        name,
        normalizeName(name) || name.toLowerCase(),
        artistNormKey(name),
        id,
      );
    } catch (err) {
      if (String((err as Error).message).includes('UNIQUE')) {
        throw conflict('已存在规范化后相同的歌手', 'duplicate_artist');
      }
      throw err;
    }
    logAudit(ctx.logger, 'artist.update', { artistId: id, name });
    return { id, name };
  });
}