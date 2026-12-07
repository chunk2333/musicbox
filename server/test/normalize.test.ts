/**
 * 单元测试：专辑/歌手同一性判定（规范化精确匹配，设计文档 §6.1）。
 */
import { describe, it, expect } from 'vitest';
import { normalizeName, albumNormKey, artistNormKey } from '../src/lib/normalize.js';

describe('normalizeName 规范化', () => {
  it('统一大小写', () => {
    expect(normalizeName('The Beatles')).toBe(normalizeName('the beatles'));
    expect(normalizeName('ABC')).toBe('abc');
  });

  it('去首尾空格、压缩内部空白', () => {
    expect(normalizeName('  周杰伦  ')).toBe('周杰伦');
    expect(normalizeName('Night  Watch')).toBe('night watch');
  });

  it('全半角统一（NFKC）', () => {
    expect(normalizeName('ＡＢＣ１２３')).toBe('abc123');
    expect(normalizeName('＊')).toBe('');
  });

  it('忽略标点差异', () => {
    expect(normalizeName("Greatest Hits!")).toBe(normalizeName('Greatest Hits'));
    expect(normalizeName('Hotel California (Live)')).toBe(normalizeName('Hotel California Live'));
    expect(normalizeName('AC/DC')).toBe('acdc');
    expect(normalizeName('R&B')).toBe('rb');
  });

  it('不同版本仍视为不同（不做模糊匹配）', () => {
    expect(normalizeName('Whatever (2020 Remaster)')).not.toBe(normalizeName('Whatever'));
  });

  it('中英文别名不识别（Jay Chou 与 周杰伦 是两个歌手）', () => {
    expect(normalizeName('Jay Chou')).not.toBe(normalizeName('周杰伦'));
  });

  it('空值安全', () => {
    expect(normalizeName(null)).toBe('');
    expect(normalizeName(undefined)).toBe('');
    expect(normalizeName('')).toBe('');
  });
});

describe('albumNormKey / artistNormKey', () => {
  it('专辑键包含专辑名+歌手名且对规范化不敏感', () => {
    expect(albumNormKey('范特西', '周杰伦')).toBe(albumNormKey(' 范特西 ', '周杰伦 '));
    expect(albumNormKey('范特西', '周杰伦')).not.toBe(albumNormKey('范特西', '蔡依林'));
    expect(albumNormKey('范特西', '周杰伦')).not.toBe(albumNormKey('Fantasy', '周杰伦'));
  });

  it('歌手键与专辑键独立', () => {
    expect(artistNormKey('周杰伦')).toBe('周杰伦');
    expect(artistNormKey('Jay Chou')).toBe('jay chou');
  });
});