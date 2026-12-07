/**
 * 公开只读 API（/api/public/*，设计文档 §8）。
 * 前台 API 一律只读；无登录；流接口只接受 trackId，不暴露真实路径（§9.4）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AppContext } from '../app.js';
import type { AlbumDto, ArtistDto, PlaylistDto, PlaylistItemDto, TrackDto } from '../types.js';
import {
  ALBUM_SELECT,
  ARTIST_SELECT,
  PLAYLIST_SELECT,
  TRACK_SELECT,
  artistHasCover,
  rowToAlbumDto,
  rowToArtistDto,
  rowToPlaylistDto,
  rowToTrackDto,
  type AlbumRow,
  type ArtistRow,
  type PlaylistRow,
  type TrackRow,
} from './mappers.js';
import { gone, notFound, tooManyRequests } from '../errors.js';
import { getSettings } from '../settings.js';
import { APP_VERSION } from '../lib/stats.js';

const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 200;

function parseLimitOffset(query: Record<string, unknown>): { limit: number; offset: number } {
  const limitRaw = Number(query.limit ?? DEFAULT_LIMIT);
  const offsetRaw = Number(query.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), MAX_LIMIT) : DEFAULT_LIMIT;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
  return { limit, offset };
}

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (m) => `\\${m}`);
}

const TRACK_SORTS: Record<string, string> = {
  title: 'COALESCE(t.title, t.original_filename)',
  artist: 'CASE WHEN a.name IS NULL THEN 1 ELSE 0 END, a.name',
  album: 'CASE WHEN al.title IS NULL THEN 1 ELSE 0 END, al.title',
  duration: 't.duration_ms',
  trackNo: 't.album_id, al.title, CASE WHEN t.track_no IS NULL THEN 1 ELSE 0 END, t.track_no',
  created: 't.created_at',
  size: 't.size_bytes',
};

export async function publicRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  app.get('/api/health', async () => ({ ok: true, version: APP_VERSION, uptimeSec: Math.round(process.uptime()) }));

  app.get('/api/public/health', async () => ({ ok: true, version: APP_VERSION }));

  // 前端需要的公共配置（错误自动下一首等默认行为）
  app.get('/api/public/config', async () => {
    const s = getSettings(db);
    return { autoNextOnError: s.autoNextOnError, version: APP_VERSION };
  });

  // ---------------- 专辑 ----------------
  app.get('/api/public/albums', async (req) => {
    const { limit, offset } = parseLimitOffset(req.query as Record<string, unknown>);
    const sort = (req.query as Record<string, unknown>).sort;
    const orderRaw = String((req.query as Record<string, unknown>).order ?? 'asc').toLowerCase();
    const dir = orderRaw === 'desc' ? 'DESC' : 'ASC';
    const orderBy =
      sort === 'artist'
        ? `artist_name ${dir}, al.title ASC`
        : sort === 'year'
          ? `al.year ${dir === 'DESC' ? 'ASC' : 'DESC'}, al.title ASC`
          : sort === 'created'
            ? `al.created_at ${dir}`
            : `al.title ${dir}`;
    const total = Number((db.prepare('SELECT COUNT(*) AS c FROM albums').get() as { c: number }).c);
    const rows = db.prepare(`${ALBUM_SELECT} ORDER BY ${orderBy} LIMIT ? OFFSET ?`).all(limit, offset) as AlbumRow[];
    return { items: rows.map(rowToAlbumDto), total, limit, offset };
  });

  app.get<{ Params: { id: string } }>('/api/public/albums/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('专辑不存在');
    const row = db.prepare(`${ALBUM_SELECT} WHERE al.id = ?`).get(id) as AlbumRow | undefined;
    if (!row) throw notFound('专辑不存在');
    const tracks = db
      .prepare(
        `${TRACK_SELECT} WHERE t.album_id = ?
         ORDER BY CASE WHEN t.disc_no IS NULL THEN 1 ELSE 0 END, t.disc_no,
                  CASE WHEN t.track_no IS NULL THEN 1 ELSE 0 END, t.track_no, t.id`,
      )
      .all(id) as TrackRow[];
    return { album: rowToAlbumDto(row), tracks: tracks.map(rowToTrackDto) };
  });

  // ---------------- 歌手 ----------------
  app.get('/api/public/artists', async (req) => {
    const { limit, offset } = parseLimitOffset(req.query as Record<string, unknown>);
    const total = Number((db.prepare('SELECT COUNT(*) AS c FROM artists').get() as { c: number }).c);
    const rows = db
      .prepare(`${ARTIST_SELECT} ORDER BY CASE WHEN ar.name = '未知歌手' THEN 1 ELSE 0 END, ar.sort_name LIMIT ? OFFSET ?`)
      .all(limit, offset) as ArtistRow[];
    return {
      items: rows.map((r) => ({ ...rowToArtistDto(r), hasCover: artistHasCover(r) })),
      total,
      limit,
      offset,
    };
  });

  app.get<{ Params: { id: string } }>('/api/public/artists/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('歌手不存在');
    const row = db.prepare(`${ARTIST_SELECT} WHERE ar.id = ?`).get(id) as ArtistRow | undefined;
    if (!row) throw notFound('歌手不存在');
    const albums = db.prepare(`${ALBUM_SELECT} WHERE al.artist_id = ? ORDER BY al.year DESC, al.title ASC`).all(id) as AlbumRow[];
    const tracks = db
      .prepare(
        `${TRACK_SELECT} WHERE t.artist_id = ?
         ORDER BY CASE WHEN t.album_id IS NULL THEN 0 ELSE 1 END,
                  al.title, CASE WHEN t.track_no IS NULL THEN 1 ELSE 0 END, t.track_no, t.id`,
      )
      .all(id) as TrackRow[];
    return {
      artist: { ...rowToArtistDto(row), hasCover: artistHasCover(row) },
      albums: albums.map(rowToAlbumDto),
      tracks: tracks.map(rowToTrackDto),
    };
  });

  // ---------------- 全部歌曲（支持排序与搜索） ----------------
  app.get('/api/public/tracks', async (req) => {
    const q = req.query as Record<string, unknown>;
    const { limit, offset } = parseLimitOffset(q);
    const orderRaw = String(q.order ?? 'asc').toLowerCase();
    const dir = orderRaw === 'desc' ? 'DESC' : 'ASC';
    const sortKey = String(q.sort ?? 'created');
    const orderBy = TRACK_SORTS[sortKey] ?? TRACK_SORTS['created']!;

    const search = String(q.q ?? '').trim();
    let where = '';
    const params: string[] = [];
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where =
        "WHERE COALESCE(t.title, t.original_filename) LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\' OR al.title LIKE ? ESCAPE '\\'";
      params.push(like, like, like);
    }
    const total = Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS c FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id ${where}`,
          )
          .get(...params) as { c: number }
      ).c,
    );
    const rows = db
      .prepare(`${TRACK_SELECT} ${where} ORDER BY ${orderBy} ${dir}, t.id ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as TrackRow[];
    return { items: rows.map(rowToTrackDto), total, limit, offset };
  });

  // ---------------- 搜索（歌名/歌手/专辑即时搜索，结果分组） ----------------
  app.get('/api/public/search', async (req) => {
    const q = String((req.query as Record<string, unknown>).q ?? '').trim();
    if (!q) return { query: '', tracks: [], albums: [], artists: [] };
    const like = `%${escapeLike(q)}%`;
    const tracks = db
      .prepare(
        `${TRACK_SELECT}
         WHERE COALESCE(t.title, t.original_filename) LIKE ? ESCAPE '\\'
            OR a.name LIKE ? ESCAPE '\\'
            OR al.title LIKE ? ESCAPE '\\'
            OR t.credits LIKE ? ESCAPE '\\'
         ORDER BY CASE WHEN COALESCE(t.title, t.original_filename) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, t.id
         LIMIT 50`,
      )
      .all(like, like, like, like, `${escapeLike(q)}%`) as TrackRow[];
    const albums = db
      .prepare(`${ALBUM_SELECT} WHERE al.title LIKE ? ESCAPE '\\' ORDER BY al.title LIMIT 20`)
      .all(like) as AlbumRow[];
    const artists = db
      .prepare(`${ARTIST_SELECT} WHERE ar.name LIKE ? ESCAPE '\\' ORDER BY ar.name LIMIT 20`)
      .all(like) as ArtistRow[];
    return {
      query: q,
      tracks: tracks.map(rowToTrackDto),
      albums: albums.map(rowToAlbumDto),
      artists: artists.map((r) => ({ ...rowToArtistDto(r), hasCover: artistHasCover(r) })),
    };
  });

  // ---------------- 共享歌单 ----------------
  app.get('/api/public/playlists', async () => {
    const rows = db.prepare(`${PLAYLIST_SELECT} ORDER BY p.position ASC, p.id ASC`).all() as PlaylistRow[];
    return { items: rows.map(rowToPlaylistDto) };
  });

  app.get<{ Params: { id: string } }>('/api/public/playlists/:id', async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('歌单不存在');
    const row = db.prepare(`${PLAYLIST_SELECT} WHERE p.id = ?`).get(id) as PlaylistRow | undefined;
    if (!row) throw notFound('歌单不存在');
    const items = db
      .prepare(
        `${TRACK_SELECT.replace('FROM tracks t', 'FROM shared_playlist_items i JOIN tracks t ON t.id = i.track_id')}
         WHERE i.playlist_id = ? ORDER BY i.position ASC`,
      )
      .all(id) as (TrackRow & { position: number })[];
    return {
      playlist: rowToPlaylistDto(row),
      tracks: items.map((r) => ({ ...rowToTrackDto(r), position: Number(r.position) })),
    };
  });

  // ---------------- 音频流（唯一出口，支持 Range/206） ----------------
  app.get<{ Params: { trackId: string } }>('/api/public/stream/:trackId', async (req, reply) => {
    const trackId = Number(req.params.trackId);
    if (!Number.isInteger(trackId) || trackId <= 0) throw notFound('曲目不存在');
    const track = db.prepare('SELECT * FROM tracks WHERE id = ?').get(trackId) as TrackRow | undefined;
    if (!track) throw notFound('曲目不存在');

    const absPath = path.join(ctx.cfg.libraryDir, track.library_path);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      // 磁盘文件丢失（§10）：前台提示"文件缺失"不可播放
      if (track.play_status !== 'missing_file') {
        db.prepare("UPDATE tracks SET play_status = 'missing_file', updated_at = ? WHERE id = ?").run(
          new Date().toISOString(),
          trackId,
        );
      }
      throw gone('此曲目的文件缺失，无法播放', 'file_missing');
    }

    const ip = req.ip ?? 'unknown';
    if (!ctx.streamGate.tryAcquire(ip)) {
      throw tooManyRequests('并发播放数已达上限，请稍后再试', 'too_many_streams');
    }
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        ctx.streamGate.release(ip);
      }
    };
    reply.raw.on('close', release);

    const contentType = track.format === 'flac' ? 'audio/flac' : 'audio/mpeg';
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Type', contentType);

    const rangeHeader = req.headers.range;
    let start = 0;
    let end = stat.size - 1;
    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m && (m[1] || m[2])) {
        if (m[1] && m[2]) {
          start = parseInt(m[1], 10);
          end = parseInt(m[2], 10);
        } else if (m[2]) {
          // 后缀范围：bytes=-N → 最后 N 字节
          start = Math.max(0, stat.size - parseInt(m[2], 10));
          end = stat.size - 1;
        } else {
          start = parseInt(m[1] ?? '0', 10);
        }
        if (start > end || start >= stat.size) {
          release();
          return reply
            .code(416)
            .header('Content-Range', `bytes */${stat.size}`)
            .header('Content-Type', 'application/json')
            .send({ error: { code: 'range_not_satisfiable', message: '请求范围无效' } });
        }
        end = Math.min(end, stat.size - 1);
        reply.code(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      }
    }
    reply.header('Content-Length', end - start + 1);
    return reply.send(fs.createReadStream(absPath, { start, end }));
  });

  // ---------------- 封面 ----------------
  app.get<{ Params: { albumId: string } }>('/api/public/cover/album/:albumId', async (req, reply) => {
    const id = Number(req.params.albumId);
    if (!Number.isInteger(id) || id <= 0) throw notFound('封面不存在');
    const album = db.prepare('SELECT cover_path FROM albums WHERE id = ?').get(id) as { cover_path: string | null } | undefined;
    if (!album) throw notFound('封面不存在');
    let coverPath = album.cover_path;
    if (!coverPath) {
      const trackCover = db
        .prepare(
          'SELECT cover_path FROM tracks WHERE album_id = ? AND cover_path IS NOT NULL ORDER BY CASE WHEN track_no IS NULL THEN 1 ELSE 0 END, track_no, id LIMIT 1',
        )
        .get(id) as { cover_path: string | null } | undefined;
      coverPath = trackCover?.cover_path ?? null;
    }
    return serveImage(reply, coverPath);
  });

  app.get<{ Params: { trackId: string } }>('/api/public/cover/track/:trackId', async (req, reply) => {
    const id = Number(req.params.trackId);
    if (!Number.isInteger(id) || id <= 0) throw notFound('封面不存在');
    const track = db.prepare('SELECT cover_path FROM tracks WHERE id = ?').get(id) as { cover_path: string | null } | undefined;
    if (!track) throw notFound('封面不存在');
    return serveImage(reply, track.cover_path);
  });

  // 共享歌单封面（管理员上传）
  app.get<{ Params: { id: string } }>('/api/public/playlist-cover/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('封面不存在');
    const playlist = db
      .prepare('SELECT cover_path FROM shared_playlists WHERE id = ?')
      .get(id) as { cover_path: string | null } | undefined;
    if (!playlist) throw notFound('封面不存在');
    return serveImage(reply, playlist.cover_path);
  });

  // ---------------- 歌词 ----------------
  app.get<{ Params: { trackId: string } }>('/api/public/lyrics/:trackId', async (req) => {
    const id = Number(req.params.trackId);
    if (!Number.isInteger(id) || id <= 0) throw notFound('歌词不存在');
    const track = db
      .prepare('SELECT lyric_path, lyric_source FROM tracks WHERE id = ?')
      .get(id) as { lyric_path: string | null; lyric_source: string | null } | undefined;
    if (!track?.lyric_path) throw notFound('暂无歌词');
    try {
      const content = await fs.promises.readFile(track.lyric_path, 'utf8');
      return { source: track.lyric_source ?? 'manual', content };
    } catch {
      throw notFound('歌词文件缺失');
    }
  });
}

const IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

async function serveImage(reply: FastifyReply, coverPath: string | null): Promise<unknown> {
  if (!coverPath) throw notFound('暂无封面');
  try {
    await fs.promises.access(coverPath, fs.constants.R_OK);
  } catch {
    throw notFound('封面文件缺失');
  }
  const ext = path.extname(coverPath).toLowerCase();
  reply.header('Content-Type', IMAGE_TYPES[ext] ?? 'application/octet-stream');
  reply.header('Cache-Control', 'public, max-age=604800');
  return reply.send(fs.createReadStream(coverPath));
}