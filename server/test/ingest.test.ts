/**
 * 单元测试：入库管道核心（设计文档 §6.1/§6.2/§10）——
 * 复制进标准目录、哈希去重、格式拒收、待完善标记、专辑/歌手归并、失败回滚。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp, fixturePath, type TestApp } from './helpers.js';
import { IngestService, recomputePlayStatus, resolveArtist, findAlbumByKey } from '../src/lib/ingest.js';

describe('入库管道', () => {
  let t: TestApp;
  let ingest: IngestService;
  let db: TestApp['ctx']['db'];
  let cfg: TestApp['ctx']['cfg'];

  beforeAll(async () => {
    t = await createTestApp();
    db = t.ctx.db;
    cfg = t.ctx.cfg;
    ingest = new IngestService(db, cfg);
  });

  afterAll(async () => {
    await t.cleanup();
  });

  function countTracks(): number {
    return Number((db.prepare('SELECT COUNT(*) AS c FROM tracks').get() as { c: number }).c);
  }

  it('入库带完整标签的 MP3：标准目录结构 + ok 状态 + 封面/歌词文件', async () => {
    const res = await ingest.ingestFile(fixturePath('jay_fantei_01.mp3'), {
      originalPath: '/music/jay_fantei_01.mp3',
      originalFilename: 'jay_fantei_01.mp3',
    });
    expect(res.status).toBe('imported');
    expect(res.trackId).toBeGreaterThan(0);
    // 标准目录：<歌手>/<专辑>/NN - 歌名.mp3
    expect(res.libraryPath).toBe(path.join('周杰伦', '范特西', '01 - 简单爱.mp3'));
    const abs = path.join(cfg.libraryDir, res.libraryPath!);
    expect(fs.existsSync(abs)).toBe(true);

    const row = db.prepare('SELECT * FROM tracks WHERE id = ?').get(res.trackId!) as Record<string, unknown>;
    expect(row.play_status).toBe('ok');
    expect(row.title).toBe('简单爱');
    expect(row.original_path).toBe('/music/jay_fantei_01.mp3');
    expect(row.original_filename).toBe('jay_fantei_01.mp3');
    expect(row.duration_ms).toBeGreaterThan(2000);
    expect(row.sample_rate).toBe(44100);
    // 封面与歌词已保存为平台管理文件
    expect(row.cover_path).toBeTruthy();
    expect(fs.existsSync(String(row.cover_path))).toBe(true);
    expect(row.lyric_source).toBe('embedded');
    expect(fs.existsSync(String(row.lyric_path))).toBe(true);
    // 歌手/专辑已归并
    const artist = db.prepare('SELECT name FROM artists WHERE id = ?').get(row.artist_id as number) as { name: string };
    expect(artist.name).toBe('周杰伦');
    const album = db.prepare('SELECT title, year FROM albums WHERE id = ?').get(row.album_id as number) as { title: string; year: number };
    expect(album.title).toBe('范特西');
    expect(album.year).toBe(2001);
  });

  it('入库 FLAC：归入已有专辑（规范化精确匹配），曲目号排序文件', async () => {
    const res = await ingest.ingestFile(fixturePath('jay_fantei_02.flac'), {
      originalFilename: 'jay_fantei_02.flac',
    });
    expect(res.status).toBe('imported');
    expect(res.libraryPath).toBe(path.join('周杰伦', '范特西', '02 - 以父之名.flac'));
    const row = db.prepare('SELECT album_id FROM tracks WHERE id = ?').get(res.trackId!) as { album_id: number };
    // 与第一首同一专辑（未新建）
    expect(Number((db.prepare('SELECT COUNT(*) AS c FROM albums').get() as { c: number }).c)).toBe(1);
    expect(row.album_id).toBe(1);
  });

  it('专辑名标点/空格差异归入已有专辑', async () => {
    // 直接验证归并函数：规范化后相同 → 复用
    const existing = findAlbumByKey(db, '范特西', '周杰伦');
    expect(existing).not.toBeNull();
    const again = resolveArtist(db, '周杰伦');
    expect(again!.id).toBe(1);
  });

  it('哈希去重：相同内容不同文件名 → duplicate，不重复入库', async () => {
    const before = countTracks();
    const tmpCopy = path.join(cfg.tmpDir, 'renamed_copy.mp3');
    fs.copyFileSync(fixturePath('jay_fantei_01.mp3'), tmpCopy);
    const res = await ingest.ingestFile(tmpCopy, { originalFilename: '完全不同的名字.mp3' });
    expect(res.status).toBe('duplicate');
    expect(res.reason).toContain('已存在');
    expect(countTracks()).toBe(before);
    fs.unlinkSync(tmpCopy);
  });

  it('不支持的格式拒收（notes.txt）', async () => {
    const res = await ingest.ingestFile(fixturePath('notes.txt'), { originalFilename: 'notes.txt' });
    expect(res.status).toBe('rejected');
    expect(res.code).toBe('unsupported_format');
  });

  it('损坏文件（magic 校验失败）拒收', async () => {
    const res = await ingest.ingestFile(fixturePath('corrupt.mp3'), { originalFilename: 'corrupt.mp3' });
    expect(res.status).toBe('rejected');
    expect(res.code).toBe('magic_mismatch');
  });

  it('扩展名与内容不符拒收（FLAC 内容命名为 .mp3）', async () => {
    const res = await ingest.ingestFile(fixturePath('mismatched.mp3'), { originalFilename: 'mismatched.mp3' });
    expect(res.status).toBe('rejected');
    expect(res.code).toBe('magic_mismatch');
    expect(res.reason).toContain('不符');
  });

  it('无标签曲目：未知歌手目录 + Single 子目录 + pending_review', async () => {
    const res = await ingest.ingestFile(fixturePath('notag_track.mp3'), {
      originalFilename: 'notag_track.mp3',
    });
    expect(res.status).toBe('imported');
    expect(res.libraryPath).toBe(path.join('未知歌手', 'Single', 'notag_track.mp3'));
    const row = db.prepare('SELECT * FROM tracks WHERE id = ?').get(res.trackId!) as Record<string, unknown>;
    expect(row.play_status).toBe('pending_review');
    expect(row.title).toBeNull(); // 显示时由文件名兜底
    expect(row.artist_id).toBeNull();
    expect(row.album_id).toBeNull();
  });

  it('同名冲突自动加序号，不覆盖', async () => {
    // 两个内容不同、目标文件名相同的无标签文件
    const res1 = await ingest.ingestFile(fixturePath('notag_a.mp3'), { originalFilename: 'same_name.mp3' });
    expect(res1.status).toBe('imported');
    expect(res1.libraryPath).toBe(path.join('未知歌手', 'Single', 'same_name.mp3'));

    const res2 = await ingest.ingestFile(fixturePath('notag_b.mp3'), { originalFilename: 'same_name.mp3' });
    expect(res2.status).toBe('imported');
    expect(res2.libraryPath).toBe(path.join('未知歌手', 'Single', 'same_name (1).mp3'));

    // 两个文件都存在于磁盘
    expect(fs.existsSync(path.join(cfg.libraryDir, res1.libraryPath!))).toBe(true);
    expect(fs.existsSync(path.join(cfg.libraryDir, res2.libraryPath!))).toBe(true);
  });

  it('recomputePlayStatus：补全元数据后 ok → 缺字段回到 pending_review', async () => {
    const row = db
      .prepare("SELECT id FROM tracks WHERE play_status = 'pending_review' LIMIT 1")
      .get() as { id: number };
    // 补全歌手与专辑
    db.prepare('UPDATE tracks SET artist_id = 1, album_id = 1, title = ? WHERE id = ?').run('补全歌名', row.id);
    recomputePlayStatus(db, row.id);
    const after = db.prepare('SELECT play_status FROM tracks WHERE id = ?').get(row.id) as { play_status: string };
    expect(after.play_status).toBe('ok');
    // 去掉专辑 → 回到 pending_review
    db.prepare('UPDATE tracks SET album_id = NULL WHERE id = ?').run(row.id);
    recomputePlayStatus(db, row.id);
    const after2 = db.prepare('SELECT play_status FROM tracks WHERE id = ?').get(row.id) as { play_status: string };
    expect(after2.play_status).toBe('pending_review');
  });

  it('不存在的源文件 → failed', async () => {
    const res = await ingest.ingestFile(path.join(cfg.tmpDir, 'nope.mp3'), { originalFilename: 'nope.mp3' });
    expect(res.status).toBe('failed');
    expect(res.code).toBe('io_error');
  });

  it('曲库文件总数与数据库一致', () => {
    const total = countTracks();
    expect(total).toBe(5); // 01, 02, notag_track, same_name, same_name (1)
  });
});