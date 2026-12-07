/**
 * 集成测试：公开只读 API（设计文档 §8 /api/public/*）。
 * 用 app.inject 直接调用路由，覆盖浏览/搜索/流（Range）/封面/歌词。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp, fixturePath, type TestApp } from './helpers.js';
import { IngestService } from '../src/lib/ingest.js';

describe('公开只读 API', () => {
  let t: TestApp;
  let track1 = 0;
  let track2 = 0;
  let track3 = 0;
  let trackNotag = 0;
  let libraryFile1 = '';

  beforeAll(async () => {
    t = await createTestApp();
    const { db, cfg } = t.ctx;
    const ingest = new IngestService(db, cfg);
    const r1 = await ingest.ingestFile(fixturePath('jay_fantei_01.mp3'), { originalFilename: 'jay_fantei_01.mp3' });
    const r2 = await ingest.ingestFile(fixturePath('jay_fantei_02.flac'), { originalFilename: 'jay_fantei_02.flac' });
    const r3 = await ingest.ingestFile(fixturePath('jay_fantei_03.mp3'), { originalFilename: 'jay_fantei_03.mp3' });
    const r4 = await ingest.ingestFile(fixturePath('notag_track.mp3'), { originalFilename: 'notag_track.mp3' });
    track1 = r1.trackId!;
    track2 = r2.trackId!;
    track3 = r3.trackId!;
    trackNotag = r4.trackId!;
    libraryFile1 = path.join(cfg.libraryDir, r1.libraryPath!);

    // 共享歌单：放入 track1/track2
    db.prepare("INSERT INTO shared_playlists (title, description, position, created_at, updated_at) VALUES ('测试歌单', '描述', 1, datetime('now'), datetime('now'))").run();
    const plId = Number((db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number | bigint }).id);
    db.prepare('INSERT INTO shared_playlist_items (playlist_id, track_id, position) VALUES (?, ?, 0)').run(plId, track1);
    db.prepare('INSERT INTO shared_playlist_items (playlist_id, track_id, position) VALUES (?, ?, 1)').run(plId, track2);
  });

  afterAll(async () => {
    await t.cleanup();
  });

  const get = (url: string) => t.app.inject({ method: 'GET', url });

  it('健康检查与公共配置', async () => {
    const health = await get('/api/health');
    expect(health.statusCode).toBe(200);
    expect(health.json().ok).toBe(true);
    const config = await get('/api/public/config');
    expect(config.statusCode).toBe(200);
    expect(typeof config.json().autoNextOnError).toBe('boolean');
  });

  it('专辑列表/详情', async () => {
    const list = await get('/api/public/albums');
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.total).toBe(1);
    expect(body.items[0].title).toBe('范特西');
    expect(body.items[0].artistName).toBe('周杰伦');
    expect(body.items[0].trackCount).toBe(3);
    expect(body.items[0].hasCover).toBe(true);

    const detail = await get(`/api/public/albums/1`);
    expect(detail.statusCode).toBe(200);
    const d = detail.json();
    expect(d.album.title).toBe('范特西');
    // 曲目按曲目号排序
    expect(d.tracks.map((x: { title: string }) => x.title)).toEqual(['简单爱', '以父之名', '停止循环']);

    const missing = await get('/api/public/albums/999');
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');
  });

  it('歌手列表/详情', async () => {
    const list = await get('/api/public/artists');
    expect(list.statusCode).toBe(200);
    const names = list.json().items.map((x: { name: string }) => x.name);
    expect(names).toContain('周杰伦');
    // 注意：歌手缺失的曲目不创建"未知歌手"实体（§6.2 显示层兜底，artist_id 为 NULL）
    expect(names).not.toContain('未知歌手');

    const detail = await get('/api/public/artists/1');
    expect(detail.statusCode).toBe(200);
    const d = detail.json();
    expect(d.artist.name).toBe('周杰伦');
    expect(d.albums.length).toBe(1);
    expect(d.tracks.length).toBe(3);
  });

  it('全部歌曲：排序与分页', async () => {
    const all = await get('/api/public/tracks');
    expect(all.json().total).toBe(4);

    const byTitle = await get('/api/public/tracks?sort=title&order=asc&limit=10');
    const titles = byTitle.json().items.map((x: { title: string }) => x.title);
    // 无标签曲目用文件名兜底显示
    expect(titles).toContain('notag_track');
    expect(titles).toContain('简单爱');

    const paged = await get('/api/public/tracks?limit=2&offset=2');
    expect(paged.json().items.length).toBe(2);
    expect(paged.json().total).toBe(4);
  });

  it('搜索：歌名/歌手/专辑分组', async () => {
    const byTitle = await get('/api/public/search?q=' + encodeURIComponent('简单'));
    expect(byTitle.json().tracks.some((x: { title: string }) => x.title === '简单爱')).toBe(true);

    const byArtist = await get('/api/public/search?q=' + encodeURIComponent('周杰'));
    expect(byArtist.json().artists.some((x: { name: string }) => x.name === '周杰伦')).toBe(true);

    const byAlbum = await get('/api/public/search?q=' + encodeURIComponent('范特西'));
    expect(byAlbum.json().albums.some((x: { title: string }) => x.title === '范特西')).toBe(true);

    const empty = await get('/api/public/search?q=' + encodeURIComponent('不存在的曲目xyz'));
    expect(empty.json().tracks.length).toBe(0);
  });

  it('共享歌单列表/详情', async () => {
    const list = await get('/api/public/playlists');
    expect(list.json().items[0].title).toBe('测试歌单');
    expect(list.json().items[0].trackCount).toBe(2);

    const detail = await get('/api/public/playlists/1');
    expect(detail.json().tracks.map((x: { title: string }) => x.title)).toEqual(['简单爱', '以父之名']);
  });

  it('音频流：200 完整响应', async () => {
    const res = await get(`/api/public/stream/${track1}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.headers['accept-ranges']).toBe('bytes');
    const expectedSize = fs.statSync(libraryFile1).size;
    expect(Number(res.headers['content-length'])).toBe(expectedSize);
    expect(res.rawPayload.length).toBe(expectedSize);
    // 内容一致
    expect(res.rawPayload.equals(fs.readFileSync(libraryFile1))).toBe(true);
  });

  it('音频流：FLAC content-type', async () => {
    const res = await get(`/api/public/stream/${track2}`);
    expect(res.headers['content-type']).toBe('audio/flac');
  });

  it('音频流：Range 请求返回 206 + 正确分片', async () => {
    const res = await get(`/api/public/stream/${track1}`);
    const size = res.rawPayload.length;
    const rangeRes = await t.app.inject({
      method: 'GET',
      url: `/api/public/stream/${track1}`,
      headers: { range: 'bytes=0-99' },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers['content-range']).toBe(`bytes 0-99/${size}`);
    expect(rangeRes.rawPayload.length).toBe(100);
    expect(rangeRes.rawPayload.equals(res.rawPayload.subarray(0, 100))).toBe(true);

    // 中段范围
    const mid = await t.app.inject({
      method: 'GET',
      url: `/api/public/stream/${track1}`,
      headers: { range: 'bytes=100-199' },
    });
    expect(mid.statusCode).toBe(206);
    expect(mid.rawPayload.equals(res.rawPayload.subarray(100, 200))).toBe(true);

    // 后缀范围
    const suffix = await t.app.inject({
      method: 'GET',
      url: `/api/public/stream/${track1}`,
      headers: { range: 'bytes=-10' },
    });
    expect(suffix.statusCode).toBe(206);
    expect(suffix.rawPayload.length).toBe(10);
    expect(suffix.rawPayload.equals(res.rawPayload.subarray(size - 10))).toBe(true);
  });

  it('音频流：不可满足的范围返回 416', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: `/api/public/stream/${track1}`,
      headers: { range: 'bytes=999999999999-' },
    });
    expect(res.statusCode).toBe(416);
  });

  it('音频流：文件缺失返回 410 并标记 missing_file', async () => {
    const notagPath = path.join(
      t.ctx.cfg.libraryDir,
      (t.ctx.db.prepare('SELECT library_path FROM tracks WHERE id = ?').get(trackNotag) as { library_path: string }).library_path,
    );
    fs.unlinkSync(notagPath);
    const res = await get(`/api/public/stream/${trackNotag}`);
    expect(res.statusCode).toBe(410);
    expect(res.json().error.code).toBe('file_missing');
    const row = t.ctx.db.prepare('SELECT play_status FROM tracks WHERE id = ?').get(trackNotag) as { play_status: string };
    expect(row.play_status).toBe('missing_file');
  });

  it('音频流：不存在的曲目 404', async () => {
    const res = await get('/api/public/stream/99999');
    expect(res.statusCode).toBe(404);
  });

  it('封面：专辑封面回退到首曲封面、单曲封面、404', async () => {
    const albumCover = await get('/api/public/cover/album/1');
    expect(albumCover.statusCode).toBe(200);
    expect(albumCover.headers['content-type']).toMatch(/^image\//);

    const trackCover = await get(`/api/public/cover/track/${track1}`);
    expect(trackCover.statusCode).toBe(200);

    // track3 无封面且不是专辑首曲 → 404
    const noCover = await get(`/api/public/cover/track/${track3}`);
    expect(noCover.statusCode).toBe(404);

    const noAlbum = await get('/api/public/cover/album/999');
    expect(noAlbum.statusCode).toBe(404);
  });

  it('歌词：内嵌歌词返回、无歌词 404', async () => {
    const res = await get(`/api/public/lyrics/${track1}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.source).toBe('embedded');
    expect(body.content).toContain('[00:00.00]');

    const none = await get(`/api/public/lyrics/${track3}`);
    expect(none.statusCode).toBe(404);
  });

  it('前台 API 一律只读：无写方法路由', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/public/tracks', payload: {} });
    expect(res.statusCode).toBe(404);
  });
});