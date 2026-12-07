import { describe, it, expect } from 'vitest';
import { parseLrc, currentLineIndex } from '../src/lib/lrc';

describe('parseLrc', () => {
  it('解析空输入', () => {
    expect(parseLrc(null)).toEqual({ lines: [], synced: false });
    expect(parseLrc('')).toEqual({ lines: [], synced: false });
    expect(parseLrc('   \n  ')).toEqual({ lines: [], synced: false });
  });

  it('解析标准 LRC（mm:ss.xx）', () => {
    const r = parseLrc('[00:01.00]第一行\n[00:05.30]第二行\n[01:02.50]第三行');
    expect(r.synced).toBe(true);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0]).toEqual({ time: 1, text: '第一行' });
    expect(r.lines[1]!.time).toBeCloseTo(5.3, 2);
    expect(r.lines[2]!.time).toBeCloseTo(62.5, 2);
  });

  it('解析 mm:ss 无小数', () => {
    const r = parseLrc('[00:12]hello');
    expect(r.synced).toBe(true);
    expect(r.lines[0]!.time).toBe(12);
  });

  it('解析 mm:ss.xxx 毫秒', () => {
    const r = parseLrc('[00:03.250]ms');
    expect(r.lines[0]!.time).toBeCloseTo(3.25, 3);
  });

  it('一行多个时间标签展开为多行并排序', () => {
    const r = parseLrc('[00:10.00][00:02.00]副歌');
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]!.time).toBe(2);
    expect(r.lines[1]!.time).toBe(10);
    expect(r.lines[0]!.text).toBe('副歌');
  });

  it('跳过元数据标签（[ti:][ar:][al:][by:][offset:]）', () => {
    const r = parseLrc('[ti:歌名]\n[ar:歌手]\n[al:专辑]\n[by:某人]\n[offset:0]\n[00:01.00]歌词一');
    expect(r.synced).toBe(true);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.text).toBe('歌词一');
  });

  it('纯文本歌词（无时间标签）synced=false', () => {
    const r = parseLrc('这是第一句\n这是第二句');
    expect(r.synced).toBe(false);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]!.time).toBeNull();
    expect(r.lines[0]!.text).toBe('这是第一句');
  });

  it('混合：时间标签行为主（synced=true），无标签文本行保留在后', () => {
    const r = parseLrc('[00:01.00]第一句\n尾白');
    expect(r.synced).toBe(true);
    expect(r.lines[0]!.time).toBe(1);
    expect(r.lines.some((l) => l.time === null && l.text === '尾白')).toBe(true);
  });

  it('忽略空行', () => {
    const r = parseLrc('\n[00:01.00]A\n\n\n[00:02.00]B\n');
    expect(r.lines).toHaveLength(2);
  });
});

describe('currentLineIndex', () => {
  const lines = [
    { time: 1, text: 'a' },
    { time: 5, text: 'b' },
    { time: 10, text: 'c' },
  ];

  it('播放未开始时返回 -1', () => {
    expect(currentLineIndex(lines, 0)).toBe(-1);
  });

  it('返回当前时间对应的行', () => {
    expect(currentLineIndex(lines, 1)).toBe(0);
    expect(currentLineIndex(lines, 4.7)).toBe(0);
    expect(currentLineIndex(lines, 5)).toBe(1);
    expect(currentLineIndex(lines, 99)).toBe(2);
  });

  it('容差 0.2 秒（提前一点点即高亮下一行）', () => {
    expect(currentLineIndex(lines, 4.9)).toBe(1);
    expect(currentLineIndex(lines, 9.85)).toBe(2);
  });
});