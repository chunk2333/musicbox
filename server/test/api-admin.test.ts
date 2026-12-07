/**
 * 集成测试：管理 API（设计文档 §8 /api/admin/*、§9 安全）。
 * 覆盖：认证流程、CSRF、局域网限定、曲库编辑/改归属/删除、封面/歌词、
 * 共享歌单、设置、密码修改、一致性检查、统计。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp, fixtureBuffer, buildMultipart, type TestApp } from './helpers.js';
import { IngestService } from '../src/lib/ingest.js';

const PASSWORD = 'admin-pass-2026';

describe('管理 API', () => {
  let t: TestApp;
  let cookie = '';
  let trackId = 0;
  let libraryFile = '';

  beforeAll(async () => {
    t = await createTestApp();
    const { db, cfg } = t.ctx;
    const ingest = new IngestService(db, cfg);
    const r = await ingest.ingestFile(path.join(process.cwd(), 'test/fixtures/jay_fantei_01.mp3'), {
      originalFilename: 'jay_fantei_01.mp3',
    });
    trackId = r.trackId!;
    libraryFile = path.join(cfg.libraryDir, r.libraryPath!);
  });

  afterAll(async () => {
    await t.cleanup();
  });

  const auth = (extra: Record<string, string> = {}) => ({ cookie, 'x-musicbox-csrf': '1', ...extra });
  type JsonBody = Record<string, unknown>;
  const get = (url: string) => t.app.inject({ method: 'GET', url, headers: auth() });
  const post = (url: string, payload: JsonBody = {}) =>
    t.app.inject({ method: 'POST', url, payload, headers: auth() });
  const patch = (url: string, payload: JsonBody) =>
    t.app.inject({ method: 'PATCH', url, payload, headers: auth() });
  const put = (url: string, payload: JsonBody = {}) =>
    t.app.inject({ method: 'PUT', url, payload, headers: auth() });
  const del = (url: string) => t.app.inject({ method: 'DELETE', url, headers: auth() });

  // ---------------------------------------------------------------------
  describe('认证与安全', () => {
    it('未初始化：session 报告 needsSetup，可直接 setup', async () => {
      const session = await t.app.inject({ method: 'GET', url: '/api/admin/session' });
      expect(session.statusCode).toBe(200);
      expect(session.json().needsSetup).toBe(true);
      expect(session.json().authenticated).toBe(false);

      const setup = await t.app.inject({
        method: 'POST',
        url: '/api/admin/setup',
        payload: { password: PASSWORD },
      });
      expect(setup.statusCode).toBe(200);
      cookie = (setup.headers['set-cookie'] as string).split(';')[0]!;
      expect(cookie).toContain('mb_admin=');

      const session2 = await t.app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie } });
      expect(session2.json().authenticated).toBe(true);
      expect(session2.json().needsSetup).toBe(false);
    });

    it('重复 setup 被拒绝', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/setup',
        payload: { password: 'another-pass-1' },
      });
      expect(res.statusCode).toBe(409);
    });

    it('未登录访问管理接口 → 401', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/admin/stats' });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('unauthorized');
    });

    it('密码错误 → 401；连续失败 5 次 → 423 锁定', async () => {
      const bad = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: 'totally-wrong-1' },
      });
      expect(bad.statusCode).toBe(401);

      // 再失败 4 次（累计 5 次），第 5 次失败触发锁定
      for (let i = 0; i < 4; i++) {
        const res = await t.app.inject({
          method: 'POST',
          url: '/api/admin/login',
          payload: { password: `wrong-${i}` },
        });
        expect(res.statusCode).toBe(i === 3 ? 423 : 401);
      }
      // 锁定期内即使密码正确也被拒绝
      const lockedRes = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: PASSWORD },
      });
      expect(lockedRes.statusCode).toBe(423);
      expect(lockedRes.json().error.code).toBe('locked');

      // 重置锁定，继续后续测试
      t.ctx.lockout.reset();
    });

    it('正确密码登录 → 新会话', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: PASSWORD },
      });
      expect(res.statusCode).toBe(200);
      const newCookie = (res.headers['set-cookie'] as string).split(';')[0]!;
      const session = await t.app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie: newCookie } });
      expect(session.json().authenticated).toBe(true);
      cookie = newCookie;
    });

    it('CSRF：管理写接口缺少自定义头 → 403', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/playlists',
        payload: { title: 'x' },
        headers: { cookie }, // 无 x-musicbox-csrf
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('csrf_failed');
    });

    it('局域网限定：非内网来源访问管理 API → 404（不暴露存在）', async () => {
      const res = await t.app.inject({
        method: 'GET',
        url: '/api/admin/stats',
        headers: { cookie },
        remoteAddress: '8.8.8.8',
      });
      expect(res.statusCode).toBe(404);
      // 内网来源正常
      const ok = await t.app.inject({
        method: 'GET',
        url: '/api/admin/stats',
        headers: { cookie },
        remoteAddress: '192.168.123.50',
      });
      expect(ok.statusCode).toBe(200);
    });

    it('局域网限定可在设置中关闭（用户自担风险）', async () => {
      const off = await put('/api/admin/settings', { lanOnlyAdmin: false });
      expect(off.statusCode).toBe(200);
      expect(off.json().lanOnlyAdmin).toBe(false);

      const publicAccess = await t.app.inject({
        method: 'GET',
        url: '/api/admin/session',
        remoteAddress: '203.0.113.9',
      });
      expect(publicAccess.statusCode).toBe(200); // 不再 404

      const on = await put('/api/admin/settings', { lanOnlyAdmin: true });
      expect(on.json().lanOnlyAdmin).toBe(true);
      const blocked = await t.app.inject({
        method: 'GET',
        url: '/api/admin/session',
        remoteAddress: '203.0.113.9',
      });
      expect(blocked.statusCode).toBe(404);
    });

    it('登出后会话失效', async () => {
      const login = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: PASSWORD },
      });
      const tmpCookie = (login.headers['set-cookie'] as string).split(';')[0]!;
      const logout = await t.app.inject({ method: 'POST', url: '/api/admin/logout', headers: { cookie: tmpCookie } });
      expect(logout.statusCode).toBe(200);
      const session = await t.app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie: tmpCookie } });
      expect(session.json().authenticated).toBe(false);
    });
  });

  // ---------------------------------------------------------------------
  describe('曲库管理', () => {
    it('曲目列表：过滤待完善/搜索/分页', async () => {
      const all = await get('/api/admin/tracks');
      expect(all.statusCode).toBe(200);
      expect(all.json().total).toBe(1);

      const search = await get('/api/admin/tracks?q=' + encodeURIComponent('简单'));
      expect(search.json().total).toBe(1);

      const pending = await get('/api/admin/tracks?filter=pending');
      expect(pending.json().total).toBe(0); // 该曲元数据完整
    });

    it('字段编辑：歌名/曲目号/credits', async () => {
      const res = await patch(`/api/admin/tracks/${trackId}`, {
        title: '简单爱（编辑）',
        trackNo: 5,
        credits: '周杰伦; 某某',
      });
      expect(res.statusCode).toBe(200);
      const dto = res.json();
      expect(dto.title).toBe('简单爱（编辑）');
      expect(dto.trackNo).toBe(5);
      expect(dto.credits).toBe('周杰伦; 某某');
    });

    it('单曲改归属：改歌手（新建）+ 改专辑（新建）', async () => {
      const r1 = await patch(`/api/admin/tracks/${trackId}`, {
        artist: { action: 'create', name: '新歌手甲' },
      });
      expect(r1.statusCode).toBe(200);
      expect(r1.json().artistName).toBe('新歌手甲');

      const r2 = await patch(`/api/admin/tracks/${trackId}`, {
        album: { action: 'create', title: '新专辑乙', year: 2020 },
      });
      expect(r2.statusCode).toBe(200);
      expect(r2.json().albumTitle).toBe('新专辑乙');
      expect(r2.json().albumYear).toBe(2020);

      // 归属到其他已有歌手
      const otherArtist = await post('/api/admin/artists', { name: '其他歌手' });
      expect(otherArtist.statusCode).toBe(200);
      const r3 = await patch(`/api/admin/tracks/${trackId}`, {
        artist: { action: 'set', id: otherArtist.json().id },
      });
      expect(r3.json().artistName).toBe('其他歌手');
    });

    it('专辑编辑与封面上传', async () => {
      const albums = await get('/api/admin/albums');
      expect(albums.json().total).toBeGreaterThanOrEqual(1);
      const albumId = albums.json().items[0].id;

      const patched = await patch(`/api/admin/albums/${albumId}`, { year: 1999 });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().year).toBe(1999);

      const { body, contentType } = buildMultipart([
        { field: 'cover', filename: 'cover.png', data: fixtureBuffer('cover.png'), contentType: 'image/png' },
      ]);
      const coverRes = await t.app.inject({
        method: 'POST',
        url: `/api/admin/albums/${albumId}/cover`,
        payload: body,
        headers: auth({ 'content-type': contentType }),
      });
      expect(coverRes.statusCode).toBe(200);
      // 公开接口可访问该封面
      const publicCover = await t.app.inject({ method: 'GET', url: `/api/public/cover/album/${albumId}` });
      expect(publicCover.statusCode).toBe(200);
      expect(publicCover.headers['content-type']).toBe('image/png');
    });

    it('非法图片上传被拒绝', async () => {
      const { body, contentType } = buildMultipart([
        { field: 'cover', filename: 'evil.txt', data: Buffer.from('not an image at all!!'), contentType: 'text/plain' },
      ]);
      const res = await t.app.inject({
        method: 'POST',
        url: `/api/admin/tracks/${trackId}/cover`,
        payload: body,
        headers: auth({ 'content-type': contentType }),
      });
      expect(res.statusCode).toBe(400);
    });

    it('歌词上传（粘贴）与清除', async () => {
      const lrc = '[00:01.00]手动上传的歌词\n[00:02.00]第二行';
      const res = await put(`/api/admin/tracks/${trackId}/lyrics`, { content: lrc });
      expect(res.statusCode).toBe(200);

      const lyrics = await t.app.inject({ method: 'GET', url: `/api/public/lyrics/${trackId}` });
      expect(lyrics.statusCode).toBe(200);
      expect(lyrics.json().source).toBe('manual');
      expect(lyrics.json().content).toBe(lrc);

      const cleared = await put(`/api/admin/tracks/${trackId}/lyrics`, { clear: true });
      expect(cleared.statusCode).toBe(200);
      const gone = await t.app.inject({ method: 'GET', url: `/api/public/lyrics/${trackId}` });
      expect(gone.statusCode).toBe(404);
    });

    it('歌手编辑', async () => {
      const artists = await get('/api/admin/artists');
      const target = artists.json().items.find((x: { name: string }) => x.name === '其他歌手');
      expect(target).toBeDefined();
      const res = await patch(`/api/admin/artists/${target.id}`, { name: '改名歌手' });
      expect(res.statusCode).toBe(200);
      expect(res.json().name).toBe('改名歌手');
    });

    it('删除歌曲：数据库行 + 磁盘文件 + 级联清理', async () => {
      // 先把该曲加入共享歌单，验证级联
      const pl = await post('/api/admin/playlists', { title: '删除级联测试' });
      const plId = pl.json().id;
      await put(`/api/admin/playlists/${plId}/tracks`, { trackIds: [trackId] });

      const res = await del(`/api/admin/tracks/${trackId}`);
      expect(res.statusCode).toBe(200);
      expect(res.json().ok).toBe(true);

      // 数据库行已删除
      const row = t.ctx.db.prepare('SELECT id FROM tracks WHERE id = ?').get(trackId);
      expect(row).toBeUndefined();
      // 歌单项级联删除
      const items = t.ctx.db
        .prepare('SELECT COUNT(*) AS c FROM shared_playlist_items WHERE track_id = ?')
        .get(trackId) as { c: number };
      expect(Number(items.c)).toBe(0);
      // 磁盘文件已删除
      expect(fs.existsSync(libraryFile)).toBe(false);
    });

    it('删除不存在的曲目 → 404', async () => {
      const res = await del('/api/admin/tracks/99999');
      expect(res.statusCode).toBe(404);
    });
  });

  // ---------------------------------------------------------------------
  describe('共享歌单管理', () => {
    let plId = 0;
    it('创建/编辑/排序/删除', async () => {
      const created = await post('/api/admin/playlists', { title: '周末放松', description: '轻音乐' });
      expect(created.statusCode).toBe(200);
      plId = created.json().id;
      expect(created.json().position).toBeGreaterThanOrEqual(1);

      const updated = await patch(`/api/admin/playlists/${plId}`, { description: ' updated' });
      expect(updated.json().description).toBe(' updated');

      const list = await get('/api/admin/playlists');
      expect(list.json().items.some((x: { id: number }) => x.id === plId)).toBe(true);
    });

    it('设置曲目（整体替换 + 排序）与校验', async () => {
      // 导入两首新曲目用于测试
      const ingest = new IngestService(t.ctx.db, t.ctx.cfg);
      const a = await ingest.ingestFile(path.join(process.cwd(), 'test/fixtures/jay_fantei_02.flac'), { originalFilename: 'a.flac' });
      const b = await ingest.ingestFile(path.join(process.cwd(), 'test/fixtures/jay_fantei_03.mp3'), { originalFilename: 'b.mp3' });

      const res = await put(`/api/admin/playlists/${plId}/tracks`, { trackIds: [b.trackId, a.trackId] });
      expect(res.statusCode).toBe(200);
      expect(res.json().trackCount).toBe(2);

      const detail = await t.app.inject({ method: 'GET', url: `/api/public/playlists/${plId}` });
      expect(detail.json().tracks[0].id).toBe(b.trackId);
      expect(detail.json().tracks[1].id).toBe(a.trackId);

      // 无效曲目 → 400
      const bad = await put(`/api/admin/playlists/${plId}/tracks`, { trackIds: [999999] });
      expect(bad.statusCode).toBe(400);
    });

    it('删除歌单', async () => {
      const res = await del(`/api/admin/playlists/${plId}`);
      expect(res.statusCode).toBe(200);
      const list = await get('/api/admin/playlists');
      expect(list.json().items.some((x: { id: number }) => x.id === plId)).toBe(false);
    });
  });

  // ---------------------------------------------------------------------
  describe('系统与设置', () => {
    it('统计接口', async () => {
      const res = await get('/api/admin/stats');
      expect(res.statusCode).toBe(200);
      const stats = res.json();
      expect(stats.tracks).toBeGreaterThanOrEqual(0);
      expect(stats.disk).toHaveProperty('freeBytes');
      expect(stats).toHaveProperty('memRssBytes');
      expect(Array.isArray(stats.recentJobs)).toBe(true);
    });

    it('系统详情', async () => {
      const res = await get('/api/admin/system');
      expect(res.statusCode).toBe(200);
      expect(res.json().paths.library).toContain('library');
      expect(res.json()).toHaveProperty('suggestionStatus');
    });

    it('设置校验：非法值 → 400', async () => {
      const bad = await put('/api/admin/settings', { maxConcurrentStreams: 999 });
      expect(bad.statusCode).toBe(400);
      const bad2 = await put('/api/admin/settings', { maxUploadMb: 1 });
      expect(bad2.statusCode).toBe(400);
    });

    it('设置更新生效', async () => {
      const res = await put('/api/admin/settings', { maxConcurrentStreams: 6, diskWarnPct: 15 });
      expect(res.statusCode).toBe(200);
      expect(res.json().maxConcurrentStreams).toBe(6);
      expect(res.json().diskWarnPct).toBe(15);
      await put('/api/admin/settings', { maxConcurrentStreams: 4, diskWarnPct: 10 });
    });

    it('一致性检查：文件丢失标记、恢复还原', async () => {
      // 导入一个专用文件
      const ingest = new IngestService(t.ctx.db, t.ctx.cfg);
      const r = await ingest.ingestFile(path.join(process.cwd(), 'test/fixtures/notag_track.mp3'), { originalFilename: 'consistency.mp3' });
      const libPath = path.join(t.ctx.cfg.libraryDir, r.libraryPath!);

      fs.unlinkSync(libPath);
      const check1 = await post('/api/admin/consistency/check');
      expect(check1.statusCode).toBe(200);
      expect(check1.json().missing).toBeGreaterThanOrEqual(1);
      const row = t.ctx.db.prepare('SELECT play_status FROM tracks WHERE id = ?').get(r.trackId!) as { play_status: string };
      expect(row.play_status).toBe('missing_file');

      // 恢复文件
      fs.copyFileSync(path.join(process.cwd(), 'test/fixtures/notag_track.mp3'), libPath);
      const check2 = await post('/api/admin/consistency/check');
      expect(check2.json().restored).toBeGreaterThanOrEqual(1);
    });

    it('修改密码：错误当前密码 → 401；正确 → 新密码可登录', async () => {
      const bad = await post('/api/admin/password', { currentPassword: 'wrong-pass', newPassword: 'new-pass-2026' });
      expect(bad.statusCode).toBe(401);

      const ok = await post('/api/admin/password', { currentPassword: PASSWORD, newPassword: 'new-pass-2026' });
      expect(ok.statusCode).toBe(200);

      const login = await t.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: 'new-pass-2026' },
      });
      expect(login.statusCode).toBe(200);
    });

    it('任务历史接口', async () => {
      const res = await get('/api/admin/jobs');
      expect(res.statusCode).toBe(200);
      expect(Array.isArray(res.json().items)).toBe(true);
    });
  });
});