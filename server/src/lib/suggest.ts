/**
 * 在线元数据建议（设计文档 §6.2 第二层）：
 * 对标签缺失项或无封面曲目，查询 MusicBrainz（元数据）与 Cover Art Archive（封面）
 * 公开 API 生成"建议"，必须经管理员确认才写入（反目标：不做无人值守自动写入）。
 *
 * - 遵循 MusicBrainz 速率政策：约 1 请求/秒，带 UA 标识；
 * - API 不可达/超时：静默跳过，记录服务状态，不影响入库；
 * - 后台进程内队列串行处理，避免并发请求。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import { nowIso } from '../db.js';
import type { BootstrapConfig } from '../config.js';
import type { SuggestionField, ServiceHealth } from '../types.js';
import { getLogger } from '../logger.js';
import { resolveArtist, createAlbum, findAlbumByKey, recomputePlayStatus } from './ingest.js';
import { randomId } from './hash.js';

const MB_BASE = 'https://musicbrainz.org/ws/2';
const CAA_BASE = 'https://coverartarchive.org';
const USER_AGENT = 'MusicBox/1.0 (private home server; personal use)';
const MB_INTERVAL_MS = 1100; // ≈1 请求/秒
const CAA_INTERVAL_MS = 600;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_COVER_BYTES = 10 * 1024 * 1024;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface MbRecording {
  id: string;
  title?: string;
  length?: number;
  'artist-credit'?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>;
}

interface MbRelease {
  id: string;
  title?: string;
  date?: string;
  'artist-credit'?: Array<{ name?: string }>;
}

export class SuggestService {
  private queue: number[] = [];
  private running = false;
  private stopped = false;
  private mbHealth: ServiceHealth = { ok: null };
  private caaHealth: ServiceHealth = { ok: null };
  private lastMbAt = 0;
  private lastCaaAt = 0;

  constructor(
    private readonly db: Db,
    private readonly cfg: BootstrapConfig,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  /** 入队待生成建议的曲目（默认：全部元数据缺失或无封面的曲目） */
  enqueue(trackIds?: number[]): number {
    let ids = trackIds;
    if (!ids || ids.length === 0) {
      const rows = this.db
        .prepare(
          `SELECT id FROM tracks
           WHERE (title IS NULL OR artist_id IS NULL OR album_id IS NULL OR cover_path IS NULL)
             AND play_status != 'missing_file'
           ORDER BY id LIMIT 500`,
        )
        .all() as Array<{ id: number }>;
      ids = rows.map((r) => Number(r.id));
    }
    const existing = new Set(this.queue);
    for (const id of ids) {
      if (!existing.has(id)) this.queue.push(id);
    }
    void this.kick();
    return ids.length;
  }

  status(): {
    musicbrainz: ServiceHealth;
    coverArtArchive: ServiceHealth;
    queueLength: number;
    running: boolean;
  } {
    return {
      musicbrainz: this.mbHealth,
      coverArtArchive: this.caaHealth,
      queueLength: this.queue.length,
      running: this.running,
    };
  }

  stop(): void {
    this.stopped = true;
  }

  private async kick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      while (this.queue.length > 0 && !this.stopped) {
        const trackId = this.queue.shift()!;
        try {
          await this.processTrack(trackId);
        } catch (err) {
          // 静默跳过，不影响其他曲目（§10）
          getLogger().warn({ err, trackId }, 'suggestion generation failed, skipped');
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async throttle(lastAt: number, interval: number): Promise<void> {
    const wait = lastAt + interval - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  private async fetchJson<T>(url: string, health: 'mb' | 'caa'): Promise<T | null> {
    if (health === 'mb') {
      await this.throttle(this.lastMbAt, MB_INTERVAL_MS);
      this.lastMbAt = Date.now();
    } else {
      await this.throttle(this.lastCaaAt, CAA_INTERVAL_MS);
      this.lastCaaAt = Date.now();
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      const healthObj = health === 'mb' ? this.mbHealth : this.caaHealth;
      healthObj.ok = false;
      healthObj.lastError = (err as Error).message;
      healthObj.lastAt = nowIso();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private markOk(health: 'mb' | 'caa'): void {
    const obj = health === 'mb' ? this.mbHealth : this.caaHealth;
    obj.ok = true;
    obj.lastError = undefined;
    obj.lastAt = nowIso();
  }

  private async processTrack(trackId: number): Promise<void> {
    const track = this.db
      .prepare(
        `SELECT t.id, t.title, t.artist_id, t.album_id, t.cover_path, t.track_no,
                a.name AS artist_name, al.title AS album_title
         FROM tracks t
         LEFT JOIN artists a ON a.id = t.artist_id
         LEFT JOIN albums al ON al.id = t.album_id
         WHERE t.id = ?`,
      )
      .get(trackId) as
      | {
          id: number;
          title: string | null;
          artist_id: number | null;
          album_id: number | null;
          cover_path: string | null;
          track_no: number | null;
          artist_name: string | null;
          album_title: string | null;
        }
      | undefined;
    if (!track) return;

    const needsMeta = !track.album_id || !track.artist_id || !track.title;
    const needsCover = !track.cover_path && !(track.album_id && this.albumHasCover(track.album_id));

    if (!needsMeta && !needsCover) return;

    // ---- MusicBrainz：recording 搜索 ----
    let mbRecording: MbRecording | null = null;
    if (needsMeta) {
      const query = track.title ? `recording:"${escapeQuery(track.title)}"` : '';
      const artistQ = track.artist_name ? ` AND artist:"${escapeQuery(track.artist_name)}"` : '';
      if (query) {
        try {
          const data = await this.fetchJson<{ recordings?: MbRecording[] }>(
            `${MB_BASE}/recording/?query=${encodeURIComponent(query + artistQ)}&fmt=json&limit=3`,
            'mb',
          );
          this.markOk('mb');
          mbRecording = data?.recordings?.[0] ?? null;
        } catch {
          mbRecording = null; // 静默跳过
        }
      }
    }

    const addSuggestion = (
      field: SuggestionField,
      value: string,
      source: 'musicbrainz' | 'cover-art-archive',
      extra: Record<string, unknown>,
    ): void => {
      const dup = this.db
        .prepare(
          "SELECT id FROM metadata_suggestions WHERE track_id = ? AND field = ? AND status = 'pending'",
        )
        .get(trackId, field);
      if (dup) return;
      this.db
        .prepare(
          `INSERT INTO metadata_suggestions (track_id, field, suggested_value, source, status, extra_json, created_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(trackId, field, value, source, JSON.stringify(extra), nowIso());
    };

    let releaseId: string | null = null;
    if (mbRecording) {
      const creditName = mbRecording['artist-credit']?.[0]?.name ?? track.artist_name ?? null;
      // 歌名缺失 → 建议
      if (!track.title && mbRecording.title) {
        addSuggestion('title', mbRecording.title, 'musicbrainz', { recordingMbid: mbRecording.id });
      }
      // 歌手缺失 → 建议
      if (!track.artist_id && creditName) {
        addSuggestion('artist', creditName, 'musicbrainz', { artistName: creditName, recordingMbid: mbRecording.id });
      }
      // 通过 recording 查 release，得到专辑名/年份
      try {
        const relData = await this.fetchJson<{ releases?: MbRelease[] }>(
          `${MB_BASE}/release/?query=${encodeURIComponent(`recording:${mbRecording.id}`)}&fmt=json&limit=1`,
          'mb',
        );
        this.markOk('mb');
        const release = relData?.releases?.[0];
        if (release) {
          releaseId = release.id;
          const year = release.date ? parseInt(release.date.slice(0, 4), 10) : null;
          if (!track.album_id && release.title) {
            addSuggestion('album', release.title, 'musicbrainz', {
              albumTitle: release.title,
              artistName: release['artist-credit']?.[0]?.name ?? creditName,
              year: Number.isFinite(year as number) ? year : null,
              releaseMbid: release.id,
            });
          }
        }
      } catch {
        /* 静默跳过 */
      }
    }

    // ---- Cover Art Archive：封面无 → 建议 ----
    if (needsCover) {
      let coverUrl: string | null = null;
      if (releaseId) {
        coverUrl = `${CAA_BASE}/release/${releaseId}/front-500`;
      } else if (mbRecording) {
        // 无 release 信息时尝试 recording 关联的 release-group（尽力而为）
        coverUrl = null;
      }
      if (coverUrl) {
        try {
          const headRes = await this.fetchImpl(coverUrl, {
            method: 'HEAD',
            headers: { 'User-Agent': USER_AGENT },
          });
          if (headRes.ok && (headRes.headers.get('content-type') ?? '').startsWith('image/')) {
            this.markOk('caa');
            addSuggestion('cover', coverUrl, 'cover-art-archive', { coverUrl, releaseMbid: releaseId });
          } else {
            this.caaHealth.ok = false;
            this.caaHealth.lastError = `HTTP ${headRes.status}`;
            this.caaHealth.lastAt = nowIso();
          }
        } catch {
          /* 静默跳过 */
        }
      }
    }
  }

  private albumHasCover(albumId: number): boolean {
    const row = this.db.prepare('SELECT cover_path FROM albums WHERE id = ?').get(albumId) as
      | { cover_path: string | null }
      | undefined;
    if (row?.cover_path) return true;
    const trackCover = this.db
      .prepare('SELECT id FROM tracks WHERE album_id = ? AND cover_path IS NOT NULL LIMIT 1')
      .get(albumId);
    return Boolean(trackCover);
  }

  // -------------------------------------------------------------------------
  // 确认机制（§6.2：管理员采纳/忽略，不做全自动写入）
  // -------------------------------------------------------------------------

  list(status?: 'pending' | 'accepted' | 'dismissed'): Array<Record<string, unknown>> {
    const where = status ? 'WHERE s.status = ?' : '';
    const params: string[] = status ? [status] : [];
    const rows = this.db
      .prepare(
        `SELECT s.*, t.title AS track_title, t.original_filename, a.name AS artist_name
         FROM metadata_suggestions s
         JOIN tracks t ON t.id = s.track_id
         LEFT JOIN artists a ON a.id = t.artist_id
         ${where}
         ORDER BY s.status = 'pending' DESC, s.id DESC
         LIMIT 500`,
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      extra: r.extra_json ? JSON.parse(String(r.extra_json)) : null,
    }));
  }

  get(
    id: number,
  ):
    | {
        id: number;
        track_id: number;
        field: string;
        suggested_value: string;
        source: string;
        status: string;
        extra_json: string | null;
        created_at: string;
      }
    | undefined {
    return this.db.prepare('SELECT * FROM metadata_suggestions WHERE id = ?').get(id) as unknown as
      | {
          id: number;
          track_id: number;
          field: string;
          suggested_value: string;
          source: string;
          status: string;
          extra_json: string | null;
          created_at: string;
        }
      | undefined;
  }

  async accept(id: number): Promise<{ ok: boolean; message: string }> {
    const sug = this.get(id);
    if (!sug) return { ok: false, message: '建议不存在' };
    if (sug.status !== 'pending') return { ok: false, message: '该建议已处理' };

    const trackId = Number(sug.track_id);
    const extra = sug.extra_json ? (JSON.parse(sug.extra_json) as Record<string, unknown>) : {};
    const field = sug.field as SuggestionField;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (field === 'title') {
        this.db.prepare('UPDATE tracks SET title = ?, updated_at = ? WHERE id = ?').run(
          sug.suggested_value,
          nowIso(),
          trackId,
        );
      } else if (field === 'artist') {
        const artistName = String(extra.artistName ?? sug.suggested_value);
        const artist = resolveArtist(this.db, artistName);
        if (artist) {
          this.db.prepare('UPDATE tracks SET artist_id = ?, updated_at = ? WHERE id = ?').run(
            artist.id,
            nowIso(),
            trackId,
          );
        }
      } else if (field === 'album') {
        const albumTitle = String(extra.albumTitle ?? sug.suggested_value);
        const artistName = extra.artistName ? String(extra.artistName) : null;
        const track = this.db.prepare('SELECT artist_id FROM tracks WHERE id = ?').get(trackId) as
          | { artist_id: number | null }
          | undefined;
        let artistId = track?.artist_id ?? null;
        if (!artistId && artistName) {
          const artist = resolveArtist(this.db, artistName);
          artistId = artist?.id ?? null;
        }
        let artistNameForAlbum = artistName;
        if (!artistNameForAlbum && artistId) {
          const row = this.db.prepare('SELECT name FROM artists WHERE id = ?').get(artistId) as
            | { name: string }
            | undefined;
          artistNameForAlbum = row?.name ?? null;
        }
        const year = typeof extra.year === 'number' ? extra.year : null;
        const album =
          findAlbumByKey(this.db, albumTitle, artistNameForAlbum) ??
          createAlbum(this.db, { title: albumTitle, artistId, artistName: artistNameForAlbum, year });
        this.db.prepare('UPDATE tracks SET album_id = ?, updated_at = ? WHERE id = ?').run(
          album.id,
          nowIso(),
          trackId,
        );
        // 曲目缺歌手时，随专辑建议一并归属到专辑歌手
        if (!track?.artist_id && artistId) {
          this.db.prepare('UPDATE tracks SET artist_id = ?, updated_at = ? WHERE id = ?').run(
            artistId,
            nowIso(),
            trackId,
          );
        }
        if (year && album.id) {
          this.db.prepare('UPDATE albums SET year = COALESCE(year, ?), updated_at = ? WHERE id = ?').run(
            year,
            nowIso(),
            album.id,
          );
        }
      } else if (field === 'cover') {
        const coverUrl = String(extra.coverUrl ?? sug.suggested_value);
        const saved = await this.downloadCover(coverUrl);
        if (!saved) {
          this.db.exec('ROLLBACK');
          return { ok: false, message: '封面下载失败（源不可达或格式不支持）' };
        }
        const track = this.db.prepare('SELECT album_id FROM tracks WHERE id = ?').get(trackId) as
          | { album_id: number | null }
          | undefined;
        if (track?.album_id) {
          const album = this.db.prepare('SELECT cover_path FROM albums WHERE id = ?').get(track.album_id) as
            | { cover_path: string | null }
            | undefined;
          if (!album?.cover_path) {
            this.db.prepare('UPDATE albums SET cover_path = ?, updated_at = ? WHERE id = ?').run(
              saved,
              nowIso(),
              track.album_id,
            );
          } else {
            this.db.prepare('UPDATE tracks SET cover_path = ?, updated_at = ? WHERE id = ?').run(
              saved,
              nowIso(),
              trackId,
            );
          }
        } else {
          this.db.prepare('UPDATE tracks SET cover_path = ?, updated_at = ? WHERE id = ?').run(
            saved,
            nowIso(),
            trackId,
          );
        }
      } else {
        this.db.exec('ROLLBACK');
        return { ok: false, message: '未知建议字段' };
      }

      this.db
        .prepare("UPDATE metadata_suggestions SET status = 'accepted' WHERE id = ?")
        .run(id);
      recomputePlayStatus(this.db, trackId);
      this.db.exec('COMMIT');
      return { ok: true, message: '已采纳' };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      return { ok: false, message: `采纳失败：${(err as Error).message}` };
    }
  }

  private async downloadCover(url: string): Promise<string | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS * 2);
      const res = await this.fetchImpl(url, { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_COVER_BYTES) return null;
      let ext = '.jpg';
      if (contentType.includes('png')) ext = '.png';
      else if (contentType.includes('webp')) ext = '.webp';
      const outPath = path.join(this.cfg.coversDir, `cover-${randomId(8)}${ext}`);
      fs.writeFileSync(outPath, buf);
      this.markOk('caa');
      return outPath;
    } catch {
      return null;
    }
  }

  dismiss(id: number): boolean {
    const info = this.db
      .prepare("UPDATE metadata_suggestions SET status = 'dismissed' WHERE id = ? AND status = 'pending'")
      .run(id);
    return Number(info.changes) > 0;
  }
}

function escapeQuery(s: string): string {
  return s.replace(/["\\]/g, ' ').trim();
}