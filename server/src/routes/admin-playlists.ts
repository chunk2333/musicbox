/**
 * 共享歌单管理（设计文档 §6.4 第 6 项）：创建/编辑/排序/删除歌单及其曲目。
 * 仅管理员可写（权限硬边界 §5）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { badRequest, notFound } from '../errors.js';
import { nowIso, transaction } from '../db.js';
import { logAudit } from '../logger.js';
import { randomId } from '../lib/hash.js';
import { PLAYLIST_SELECT, rowToPlaylistDto, type PlaylistRow } from './mappers.js';

const MAX_COVER_BYTES = 10 * 1024 * 1024;

export async function adminPlaylistRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  app.get('/playlists', async () => {
    const rows = db.prepare(`${PLAYLIST_SELECT} ORDER BY p.position ASC, p.id ASC`).all() as PlaylistRow[];
    return { items: rows.map(rowToPlaylistDto) };
  });

  app.post<{ Body: { title?: string; description?: string } }>('/playlists', async (req) => {
    const title = String(req.body?.title ?? '').trim();
    if (!title) throw badRequest('歌单标题不能为空', 'invalid_title');
    if (title.length > 200) throw badRequest('标题过长', 'invalid_title');
    const description = req.body?.description ? String(req.body.description).slice(0, 2000) : null;
    const posRow = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM shared_playlists').get() as { m: number };
    const info = db
      .prepare('INSERT INTO shared_playlists (title, description, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(title, description, Number(posRow.m) + 1, nowIso(), nowIso());
    logAudit(ctx.logger, 'playlist.create', { playlistId: Number(info.lastInsertRowid), title });
    const row = db.prepare(`${PLAYLIST_SELECT} WHERE p.id = ?`).get(info.lastInsertRowid) as PlaylistRow;
    return rowToPlaylistDto(row);
  });

  app.patch<{ Params: { id: string }; Body: { title?: string; description?: string | null; position?: number } }>(
    '/playlists/:id',
    async (req) => {
      const id = Number(req.params.id);
      const playlist = db.prepare('SELECT * FROM shared_playlists WHERE id = ?').get(id);
      if (!playlist) throw notFound('歌单不存在');
      const body = req.body ?? {};
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (body.title !== undefined) {
        const t = String(body.title).trim();
        if (!t) throw badRequest('歌单标题不能为空', 'invalid_title');
        sets.push('title = ?');
        params.push(t);
      }
      if (body.description !== undefined) {
        sets.push('description = ?');
        params.push(body.description === null ? null : String(body.description).slice(0, 2000));
      }
      if (body.position !== undefined) {
        sets.push('position = ?');
        params.push(Math.trunc(Number(body.position)) || 0);
      }
      if (!sets.length) throw badRequest('没有可更新的字段', 'nothing_to_update');
      sets.push('updated_at = ?');
      params.push(nowIso(), id);
      db.prepare(`UPDATE shared_playlists SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      logAudit(ctx.logger, 'playlist.update', { playlistId: id, fields: Object.keys(body) });
      const row = db.prepare(`${PLAYLIST_SELECT} WHERE p.id = ?`).get(id) as PlaylistRow;
      return rowToPlaylistDto(row);
    },
  );

  app.delete<{ Params: { id: string } }>('/playlists/:id', async (req) => {
    const id = Number(req.params.id);
    const playlist = db.prepare('SELECT cover_path FROM shared_playlists WHERE id = ?').get(id) as
      | { cover_path: string | null }
      | undefined;
    if (!playlist) throw notFound('歌单不存在');
    db.prepare('DELETE FROM shared_playlists WHERE id = ?').run(id);
    if (playlist.cover_path) fs.promises.unlink(playlist.cover_path).catch(() => undefined);
    logAudit(ctx.logger, 'playlist.delete', { playlistId: id });
    return { ok: true };
  });

  // 整体替换歌单曲目（含排序）
  app.put<{ Params: { id: string }; Body: { trackIds?: unknown } }>('/playlists/:id/tracks', async (req) => {
    const id = Number(req.params.id);
    const playlist = db.prepare('SELECT id FROM shared_playlists WHERE id = ?').get(id);
    if (!playlist) throw notFound('歌单不存在');
    const trackIdsRaw = req.body?.trackIds;
    if (!Array.isArray(trackIdsRaw) || trackIdsRaw.some((t) => !Number.isInteger(Number(t)) || Number(t) <= 0)) {
      throw badRequest('trackIds 必须是正整数数组', 'invalid_track_ids');
    }
    const trackIds = (trackIdsRaw as unknown[]).map(Number);
    if (trackIds.length > 2000) throw badRequest('歌单曲目过多（上限 2000）', 'too_many_tracks');

    transaction(db, () => {
      // 校验曲目存在
      for (const trackId of trackIds) {
        const exists = db.prepare('SELECT id FROM tracks WHERE id = ?').get(trackId);
        if (!exists) throw badRequest(`曲目不存在：${trackId}`, 'track_not_found');
      }
      db.prepare('DELETE FROM shared_playlist_items WHERE playlist_id = ?').run(id);
      const insert = db.prepare(
        'INSERT INTO shared_playlist_items (playlist_id, track_id, position) VALUES (?, ?, ?)',
      );
      trackIds.forEach((trackId, position) => insert.run(id, trackId, position));
      db.prepare('UPDATE shared_playlists SET updated_at = ? WHERE id = ?').run(nowIso(), id);
    });
    logAudit(ctx.logger, 'playlist.tracks_updated', { playlistId: id, count: trackIds.length });
    const row = db.prepare(`${PLAYLIST_SELECT} WHERE p.id = ?`).get(id) as PlaylistRow;
    return rowToPlaylistDto(row);
  });

  // 歌单封面
  app.post<{ Params: { id: string } }>('/playlists/:id/cover', async (req) => {
    const id = Number(req.params.id);
    const playlist = db.prepare('SELECT cover_path FROM shared_playlists WHERE id = ?').get(id) as
      | { cover_path: string | null }
      | undefined;
    if (!playlist) throw notFound('歌单不存在');
    const part = await req.file();
    if (!part) throw badRequest('缺少图片文件', 'no_file');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of part.file) {
      size += (chunk as Buffer).length;
      if (size > MAX_COVER_BYTES) throw badRequest('封面图片超过 10MB 上限', 'cover_too_large');
      chunks.push(chunk as Buffer);
    }
    const buf = Buffer.concat(chunks);
    let ext = '';
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = '.jpg';
    else if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ext = '.png';
    else if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = '.webp';
    if (!ext) throw badRequest('仅支持 JPEG/PNG/WebP 图片', 'unsupported_image');
    const coverPath = path.join(ctx.cfg.coversDir, `playlist-${randomId(8)}${ext}`);
    fs.writeFileSync(coverPath, buf);
    db.prepare('UPDATE shared_playlists SET cover_path = ?, updated_at = ? WHERE id = ?').run(coverPath, nowIso(), id);
    if (playlist.cover_path && playlist.cover_path !== coverPath) {
      fs.promises.unlink(playlist.cover_path).catch(() => undefined);
    }
    logAudit(ctx.logger, 'playlist.cover_uploaded', { playlistId: id });
    return { ok: true };
  });
}