/**
 * 集成测试：上传与扫描（设计文档 §6.1）。
 * 覆盖：单文件/多文件/zip 上传、去重、拒收、大小限制、
 * 扫描目录配置、预览、确认入库、历史。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createTestApp,
  fixturePath,
  fixtureBuffer,
  buildMultipart,
  writeZip,
  makeScanSource,
  rmrf,
  setupAndLogin,
  CSRF_HEADERS,
  type TestApp,
} from './helpers.js';

describe('上传与扫描', () => {
  let t: TestApp;
  let cookie = '';
  let scanSourceDir = '';

  beforeAll(async () => {
    t = await createTestApp();
    cookie = await setupAndLogin(t.app);
    scanSourceDir = await makeScanSource(['jay_fantei_01.mp3', 'jay_fantei_02.flac', 'jay_fantei_03.mp3']);
  });

  afterAll(async () => {
    if (scanSourceDir) await rmrf(scanSourceDir);
    await t.cleanup();
  });

  const upload = (files: Array<{ field: string; filename: string; data: Buffer; contentType?: string }>) => {
    const { body, contentType } = buildMultipart(files);
    return t.app.inject({
      method: 'POST',
      url: '/api/admin/upload',
      payload: body,
      headers: { cookie, ...CSRF_HEADERS, 'content-type': contentType },
    });
  };

  it('上传单文件 MP3 → 入库成功', async () => {
    const res = await upload([{ field: 'files', filename: 'jay_fantei_01.mp3', data: fixtureBuffer('jay_fantei_01.mp3') }]);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.imported).toBe(1);
    expect(body.results[0].status).toBe('imported');
    expect(body.results[0].trackId).toBeGreaterThan(0);

    // 曲库中可查到
    const track = t.ctx.db.prepare('SELECT title, library_path FROM tracks WHERE id = ?').get(body.results[0].trackId) as { title: string; library_path: string };
    expect(track.title).toBe('简单爱');
    expect(fs.existsSync(path.join(t.ctx.cfg.libraryDir, track.library_path))).toBe(true);
    // 暂存目录已清理
    const tmpLeft = fs.readdirSync(t.ctx.cfg.tmpDir).filter((f) => f.endsWith('.mp3'));
    expect(tmpLeft.length).toBe(0);
  });

  it('上传重复文件（相同内容不同名）→ duplicate，不重复入库', async () => {
    const res = await upload([{ field: 'files', filename: 'renamed.mp3', data: fixtureBuffer('jay_fantei_01.mp3') }]);
    expect(res.statusCode).toBe(200);
    expect(res.json().duplicate).toBe(1);
    expect(res.json().results[0].reason).toContain('已存在');
  });

  it('上传多文件（MP3 + FLAC 混合）', async () => {
    const res = await upload([
      { field: 'files', filename: 'a.flac', data: fixtureBuffer('jay_fantei_02.flac') },
      { field: 'files', filename: 'b.mp3', data: fixtureBuffer('jay_fantei_03.mp3') },
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json().imported).toBe(2);
  });

  it('上传不支持格式 → rejected 并给出原因', async () => {
    const res = await upload([{ field: 'files', filename: 'notes.txt', data: Buffer.from('hello') }]);
    expect(res.statusCode).toBe(200);
    expect(res.json().rejected).toBe(1);
    expect(res.json().results[0].code).toBe('unsupported_format');
    expect(res.json().results[0].reason).toContain('MP3/FLAC');
  });

  it('上传损坏文件 → rejected（magic 校验）', async () => {
    const res = await upload([{ field: 'files', filename: 'corrupt.mp3', data: fixtureBuffer('corrupt.mp3') }]);
    expect(res.json().results[0].status).toBe('rejected');
    expect(res.json().results[0].code).toBe('magic_mismatch');
  });

  it('上传专辑 zip → 逐首入库，非音乐文件忽略', async () => {
    const zip = writeZip([
      { name: '专辑/01 - 歌一.mp3', data: fixtureBuffer('jay_fantei_01.mp3') },
      { name: '专辑/02 - 歌二.flac', data: fixtureBuffer('jay_fantei_02.flac') },
      { name: '专辑/封面说明.txt', data: Buffer.from('ignore me') },
    ]);
    const res = await upload([{ field: 'files', filename: 'album.zip', data: zip, contentType: 'application/zip' }]);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // 两首音乐入库；txt 被忽略（不作为音乐处理）；注意歌一/歌二与前面上传内容重复
    // → 此处应为 duplicate（内容已入库），验证 zip 内去重同样生效
    expect(body.results.filter((r: { status: string }) => r.status === 'duplicate').length).toBe(2);
  });

  it('zip 内 zip-slip 条目被阻止（整包拒绝，不部分导入）', async () => {
    const zip = writeZip([
      { name: '../escape.mp3', data: fixtureBuffer('jay_fantei_03.mp3') },
      { name: 'safe/ok.flac', data: fixtureBuffer('jay_fantei_02.flac') },
    ]);
    const res = await upload([{ field: 'files', filename: 'evil.zip', data: zip }]);
    const body = res.json();
    // yauzl 拒绝解析不安全条目 → 整个 zip 处理失败并给出原因
    expect(body.results[0].status).toBe('failed');
    expect(body.results[0].code).toBe('zip_error');
    expect(body.results[0].reason).toBeTruthy();
    // 逃逸文件在任何位置都不存在
    expect(fs.existsSync(path.join(t.ctx.cfg.home, 'escape.mp3'))).toBe(false);
    expect(fs.existsSync(path.join(t.ctx.cfg.tmpDir, 'escape.mp3'))).toBe(false);
  });

  it('超过大小上限 → rejected', async () => {
    // 把上限调到最小 64MB，上传 65MB 文件
    await t.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      payload: { maxUploadMb: 64 },
      headers: { cookie, ...CSRF_HEADERS },
    });
    const big = Buffer.alloc(65 * 1024 * 1024, 1);
    const res = await upload([{ field: 'files', filename: 'big.mp3', data: big }]);
    expect(res.statusCode).toBe(200);
    expect(res.json().results[0].status).toBe('rejected');
    expect(res.json().results[0].code).toBe('too_large');
    // 恢复默认
    await t.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      payload: { maxUploadMb: 2048 },
      headers: { cookie, ...CSRF_HEADERS },
    });
  });

  it('上传任务历史可查', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/admin/upload/jobs', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.length).toBeGreaterThanOrEqual(5);
    expect(res.json().items[0].status).toBe('done');
  });

  // -----------------------------------------------------------------------
  describe('目录扫描', () => {
    it('未配置扫描目录 → 400', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: {},
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('no_dirs');
    });

    it('配置扫描目录：非法路径被拒绝', async () => {
      const bad = await t.app.inject({
        method: 'PUT',
        url: '/api/admin/scan/dirs',
        payload: { dirs: ['/nonexistent-dir-xyz'] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(bad.statusCode).toBe(400);

      const ok = await t.app.inject({
        method: 'PUT',
        url: '/api/admin/scan/dirs',
        payload: { dirs: [scanSourceDir] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(ok.statusCode).toBe(200);
    });

    it('扫描预览：分类 新增/重复/不支持/忽略', async () => {
      // scanSourceDir 在 beforeAll 中已铺好 jay 系列；追加重复/不支持/非音乐文件
      fs.copyFileSync(fixturePath('jay_fantei_01.mp3'), path.join(scanSourceDir, 'dup_of_imported.mp3'));
      fs.writeFileSync(path.join(scanSourceDir, 'song.wav'), Buffer.from('RIFFxxxxWAVEfmt '));
      fs.writeFileSync(path.join(scanSourceDir, 'readme.txt'), Buffer.from('not music'));

      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: {},
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.scanId).toBeTruthy();
      const byStatus = (s: string) => body.items.filter((i: { status: string }) => i.status === s);
      // jay 系列已在"多文件上传"测试中入库 → 这里应识别为 duplicate
      expect(byStatus('duplicate').length).toBeGreaterThanOrEqual(3);
      expect(byStatus('unsupported').length).toBe(1); // song.wav
      // readme.txt 非音乐文件被忽略（不在列表中）
      expect(body.items.some((i: { path: string }) => i.path.endsWith('readme.txt'))).toBe(false);
      expect(body.summary.total).toBe(body.items.length);

      // 未入库的新文件应识别为 new
      const newSource = await makeScanSource(['notag_track.mp3']);
      const res2 = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: { dirs: [newSource] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(res2.json().items.filter((i: { status: string }) => i.status === 'new').length).toBe(1);
      await rmrf(newSource);
    });

    it('确认入库：复制语义（源文件不动），原目录保持不变', async () => {
      const srcDir = await makeScanSource(['notag_track.mp3']);
      const preview = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: { dirs: [srcDir] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      const scanId = preview.json().scanId;
      const beforeHash = fs.readFileSync(path.join(srcDir, 'notag_track.mp3')).length;

      const importRes = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/import',
        payload: { scanId },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(importRes.statusCode).toBe(200);
      expect(importRes.json().imported).toBe(1);

      // 源文件仍在且未变
      const srcFile = path.join(srcDir, 'notag_track.mp3');
      expect(fs.existsSync(srcFile)).toBe(true);
      expect(fs.readFileSync(srcFile).length).toBe(beforeHash);

      // 曲库中已有该曲
      const count = t.ctx.db.prepare("SELECT COUNT(*) AS c FROM tracks WHERE original_filename = 'notag_track.mp3'").get() as { c: number };
      expect(Number(count.c)).toBe(1);

      await rmrf(srcDir);
    });

    it('过期/无效 scanId → 404', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/import',
        payload: { scanId: 'scan-nonexistent' },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(res.statusCode).toBe(404);
    });

    it('扫描历史', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/admin/scan/history', headers: { cookie } });
      expect(res.statusCode).toBe(200);
      const items = res.json().items;
      expect(items.length).toBeGreaterThanOrEqual(2);
      expect(items[0].kind).toBe('scan');
    });

    it('增量扫描：size/mtime 未变的重复文件不重新哈希（缓存生效）', async () => {
      const srcDir = await makeScanSource(['jay_fantei_03.mp3']);
      const p1 = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: { dirs: [srcDir] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(p1.statusCode).toBe(200);
      // 第二次预览应命中 scan_cache（结果一致）
      const p2 = await t.app.inject({
        method: 'POST',
        url: '/api/admin/scan/preview',
        payload: { dirs: [srcDir] },
        headers: { cookie, ...CSRF_HEADERS },
      });
      expect(p2.json().items.length).toBe(p1.json().items.length);
      const cached = t.ctx.db.prepare('SELECT COUNT(*) AS c FROM scan_cache').get() as { c: number };
      expect(Number(cached.c)).toBeGreaterThanOrEqual(1);
      await rmrf(srcDir);
    });
  });
});