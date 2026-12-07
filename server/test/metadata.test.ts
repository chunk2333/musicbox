/**
 * 单元测试：元数据提取（music-metadata）、格式魔数校验（设计文档 §6.2/§9.5）。
 */
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { extractMetadata, sniffFormat, formatFromExtension, readHead } from '../src/lib/metadata.js';
import { fixturePath, fixtureBuffer } from './helpers.js';

describe('sniffFormat / formatFromExtension（双重校验）', () => {
  it('ID3 头识别为 mp3', () => {
    expect(sniffFormat(fixtureBuffer('jay_fantei_01.mp3').subarray(0, 4))).toBe('mp3');
  });

  it('fLaC 头识别为 flac', () => {
    expect(sniffFormat(fixtureBuffer('jay_fantei_02.flac').subarray(0, 4))).toBe('flac');
  });

  it('MPEG 帧同步识别为 mp3', () => {
    expect(sniffFormat(Buffer.from([0xff, 0xfb, 0x90, 0x00]))).toBe('mp3');
  });

  it('垃圾数据无法识别', () => {
    expect(sniffFormat(fixtureBuffer('corrupt.mp3').subarray(0, 4))).toBeNull();
    expect(sniffFormat(Buffer.from('hello world!'))).toBeNull();
  });

  it('扩展名识别', () => {
    expect(formatFromExtension('a.MP3')).toBe('mp3');
    expect(formatFromExtension('b.FlAc')).toBe('flac');
    expect(formatFromExtension('c.wav')).toBeNull();
    expect(formatFromExtension('noext')).toBeNull();
  });

  it('readHead 读取文件头', async () => {
    const head = await readHead(fixturePath('jay_fantei_02.flac'), 4);
    expect(head.toString('latin1')).toBe('fLaC');
  });
});

describe('extractMetadata：完整标签 MP3', () => {
  it('提取歌名/歌手/专辑/曲目号/年份/时长/采样率', async () => {
    const meta = await extractMetadata(fixturePath('jay_fantei_01.mp3'), 'mp3');
    expect(meta.title).toBe('简单爱');
    expect(meta.artist).toBe('周杰伦');
    expect(meta.album).toBe('范特西');
    expect(meta.trackNo).toBe(1);
    expect(meta.year).toBe(2001);
    expect(meta.durationMs).toBeGreaterThan(2000);
    expect(meta.sampleRate).toBe(44100);
    expect(meta.format).toBe('mp3');
  });

  it('提取内嵌封面（魔数判定为 jpeg）', async () => {
    const meta = await extractMetadata(fixturePath('jay_fantei_01.mp3'), 'mp3');
    expect(meta.cover).not.toBeNull();
    expect(meta.cover!.data.length).toBeGreaterThan(100);
    expect(meta.cover!.ext).toBe('.jpg');
    expect(Array.from(meta.cover!.data.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it('提取内嵌歌词（TXXX:USLT 帧）', async () => {
    const meta = await extractMetadata(fixturePath('jay_fantei_01.mp3'), 'mp3');
    expect(meta.lyrics).toContain('[00:00.00]');
    expect(meta.lyrics).toContain('简单爱');
  });
});

describe('extractMetadata：FLAC', () => {
  it('提取 Vorbis 注释标签', async () => {
    const meta = await extractMetadata(fixturePath('jay_fantei_02.flac'), 'flac');
    expect(meta.title).toBe('以父之名');
    expect(meta.artist).toBe('周杰伦');
    expect(meta.album).toBe('范特西');
    expect(meta.trackNo).toBe(2);
    expect(meta.year).toBe(2001);
    expect(meta.durationMs).toBeGreaterThan(2000);
  });

  it('提取内嵌封面与歌词', async () => {
    const meta = await extractMetadata(fixturePath('jay_fantei_02.flac'), 'flac');
    expect(meta.cover).not.toBeNull();
    expect(meta.lyrics).toContain('以父之名');
  });
});

describe('extractMetadata：无标签文件', () => {
  it('标签字段为 null（歌名由文件名兜底）', async () => {
    const meta = await extractMetadata(fixturePath('notag_track.mp3'), 'mp3');
    expect(meta.title).toBeNull();
    expect(meta.artist).toBeNull();
    expect(meta.album).toBeNull();
    expect(meta.trackNo).toBeNull();
    expect(meta.cover).toBeNull();
    expect(meta.lyrics).toBeNull();
    // 时长/采样率仍可从容器读取
    expect(meta.durationMs).toBeGreaterThan(1000);
    expect(meta.sampleRate).toBe(44100);
  });
});