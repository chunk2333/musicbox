/**
 * 集成测试：在线元数据建议（MusicBrainz / Cover Art Archive，设计文档 §6.2）。
 * 用 mock fetch 验证：建议生成 → 管理员采纳/忽略 → 服务状态记录。
 *
 * 场景：一首"有歌名但缺歌手/专辑/封面"的曲目（模拟标签缺失），
 * MB recording 搜索 → release 查询 → CAA 封面探测 全链路。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp, setupAndLogin, CSRF_HEADERS, fixturePath, fixtureBuffer, type TestApp } from './helpers.js';
import { IngestService } from '../src/lib/ingest.js';
import type { FetchLike } from '../src/lib/suggest.js';

const PNG_BYTES = fixtureBuffer('cover.png');

async function waitUntil(fn: () => boolean, timeoutMs = 25_000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, 100));
  }
}

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const okFetch: FetchLike = async (url, init) => {
  if (url.includes('musicbrainz.org/ws/2/recording/')) {
    return jsonResponse({
      recordings: [
        {
          id: 'rec-mbid-1',
          title: '测试之歌',
          'artist-credit': [{ name: '测试歌手', artist: { name: '测试歌手' } }],
        },
      ],
    });
  }
  if (url.includes('musicbrainz.org/ws/2/release/')) {
    return jsonResponse({
      releases: [
        {
          id: 'rel-mbid-1',
          title: '测试专辑',
          date: '2020-05-01',
          'artist-credit': [{ name: '测试歌手' }],
        },
      ],
    });
  }
  if (url.startsWith('https://coverartarchive.org/')) {
    if (init?.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response(new Uint8Array(PNG_BYTES), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    });
  }
  return new Response('not found', { status: 404 });
};

describe('元数据建议服务', () => {
  let t: TestApp;
  let cookie = '';
  let trackId = 0;
  const requestedUrls: string[] = [];

  const trackedFetch: FetchLike = async (url, init) => {
    requestedUrls.push(url);
    return okFetch(url, init);
  };

  beforeAll(async () => {
    t = await createTestApp({ fetchImpl: trackedFetch });
    cookie = await setupAndLogin(t.app);
    const ingest = new IngestService(t.ctx.db, t.ctx.cfg);
    // 有歌名（停止循环）但缺歌手/专辑/封面 → 触发建议生成
    const r = await ingest.ingestFile(fixturePath('jay_fantei_03.mp3'), { originalFilename: 'need_meta.mp3' });
    trackId = r.trackId!;
    t.ctx.db.prepare('UPDATE tracks SET artist_id = NULL, album_id = NULL WHERE id = ?').run(trackId);
  });

  afterAll(async () => {
    await t.cleanup();
  });

  it('生成建议：MB 匹配 → artist/album/cover 三条待处理建议', async () => {
    const gen = await t.app.inject({
      method: 'POST',
      url: '/api/admin/suggestions/generate',
      payload: { trackIds: [trackId] },
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(gen.statusCode).toBe(200);
    expect(gen.json().queued).toBe(1);

    await waitUntil(() => {
      const s = t.ctx.suggest.status();
      return !s.running && s.queueLength === 0;
    });

    const list = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=pending',
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);
    const fields = list.json().items.map((x: { field: string }) => x.field).sort();
    // 歌名已存在 → 无 title 建议；缺歌手/专辑/封面 → 三条
    expect(fields).toEqual(['album', 'artist', 'cover']);

    // 遵循速率政策：请求了 MusicBrainz 与 CAA
    expect(requestedUrls.some((u) => u.includes('musicbrainz.org'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('coverartarchive.org'))).toBe(true);

    // 服务状态 ok
    const status = t.ctx.suggest.status();
    expect(status.musicbrainz.ok).toBe(true);
    expect(status.coverArtArchive.ok).toBe(true);
  });

  it('采纳专辑建议：创建歌手/专辑归属并写入年份', async () => {
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=pending',
      headers: { cookie },
    });
    const albumSug = list.json().items.find((x: { field: string }) => x.field === 'album');
    expect(albumSug).toBeDefined();

    const res = await t.app.inject({
      method: 'POST',
      url: `/api/admin/suggestions/${albumSug.id}/accept`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(res.statusCode).toBe(200);

    const track = t.ctx.db
      .prepare('SELECT artist_id, album_id FROM tracks WHERE id = ?')
      .get(trackId) as { artist_id: number | null; album_id: number | null };
    expect(track.album_id).toBeTruthy();
    expect(track.artist_id).toBeTruthy();

    const album = t.ctx.db
      .prepare('SELECT title, year FROM albums WHERE id = ?')
      .get(track.album_id!) as { title: string; year: number | null };
    expect(album.title).toBe('测试专辑');
    expect(album.year).toBe(2020);

    const artist = t.ctx.db
      .prepare('SELECT name FROM artists WHERE id = ?')
      .get(track.artist_id!) as { name: string };
    expect(artist.name).toBe('测试歌手');
  });

  it('采纳封面议：下载图片并挂载到专辑', async () => {
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=pending',
      headers: { cookie },
    });
    const coverSug = list.json().items.find((x: { field: string }) => x.field === 'cover');
    expect(coverSug).toBeDefined();

    const res = await t.app.inject({
      method: 'POST',
      url: `/api/admin/suggestions/${coverSug.id}/accept`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(res.statusCode).toBe(200);

    const album = t.ctx.db
      .prepare('SELECT cover_path FROM albums WHERE id = (SELECT album_id FROM tracks WHERE id = ?)')
      .get(trackId) as { cover_path: string | null };
    expect(album.cover_path).toBeTruthy();
    expect(fs.existsSync(album.cover_path!)).toBe(true);

    // 公开封面接口可访问
    const publicCover = await t.app.inject({ method: 'GET', url: '/api/public/cover/album/1' });
    // 专辑 id 不一定是 1，用真实 id 验证
    const albumId = t.ctx.db
      .prepare('SELECT album_id FROM tracks WHERE id = ?')
      .get(trackId) as { album_id: number };
    const realCover = await t.app.inject({ method: 'GET', url: `/api/public/cover/album/${albumId.album_id}` });
    expect(realCover.statusCode).toBe(200);
  });

  it('忽略建议：状态变为 dismissed，不再出现在待处理', async () => {
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=pending',
      headers: { cookie },
    });
    const artistSug = list.json().items.find((x: { field: string }) => x.field === 'artist');
    expect(artistSug).toBeDefined();

    const res = await t.app.inject({
      method: 'POST',
      url: `/api/admin/suggestions/${artistSug.id}/dismiss`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(res.statusCode).toBe(200);

    const after = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=pending',
      headers: { cookie },
    });
    expect(after.json().items.some((x: { id: number }) => x.id === artistSug.id)).toBe(false);
  });

  it('重复采纳已处理的建议 → 400', async () => {
    const list = await t.app.inject({
      method: 'GET',
      url: '/api/admin/suggestions?status=dismissed',
      headers: { cookie },
    });
    const dismissed = list.json().items[0];
    expect(dismissed).toBeDefined();
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/admin/suggestions/${dismissed.id}/accept`,
      headers: { cookie, ...CSRF_HEADERS },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('建议服务：在线 API 不可达时静默跳过', () => {
  it('网络失败 → 无建议、服务状态记录错误、不抛异常', async () => {
    const failFetch: FetchLike = async () => {
      throw new Error('network down');
    };
    const t2 = await createTestApp({ fetchImpl: failFetch });
    try {
      const ingest = new IngestService(t2.ctx.db, t2.ctx.cfg);
      // 有歌名的曲目（触发 MB 搜索 → 搜索失败）
      const r = await ingest.ingestFile(fixturePath('jay_fantei_03.mp3'), { originalFilename: 'fail_case.mp3' });
      t2.ctx.db.prepare('UPDATE tracks SET album_id = NULL WHERE id = ?').run(r.trackId!);

      const cookie2 = await setupAndLogin(t2.app);
      const gen = await t2.app.inject({
        method: 'POST',
        url: '/api/admin/suggestions/generate',
        payload: { trackIds: [r.trackId!] },
        headers: { cookie: cookie2, ...CSRF_HEADERS },
      });
      expect(gen.statusCode).toBe(200);

      await waitUntil(() => {
        const s = t2.ctx.suggest.status();
        return !s.running && s.queueLength === 0;
      });

      const status = t2.ctx.suggest.status();
      expect(status.musicbrainz.ok).toBe(false);
      expect(status.musicbrainz.lastError).toBeTruthy();

      const list = await t2.app.inject({
        method: 'GET',
        url: '/api/admin/suggestions?status=pending',
        headers: { cookie: cookie2 },
      });
      expect(list.json().items.length).toBe(0);
    } finally {
      await t2.cleanup();
    }
  });
});