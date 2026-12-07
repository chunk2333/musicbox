import { describe, it, expect } from 'vitest';
import {
  formatDuration,
  formatTime,
  formatBytes,
  formatBitrate,
  qualityLabel,
  formatDateTime,
  formatRelative,
  formatTotalDuration,
  formatUptimeSafe,
} from '../src/lib/format';

describe('formatDuration / formatTime', () => {
  it('毫秒 → m:ss 或 h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_661_000)).toBe('1:01:01');
    expect(formatDuration(null)).toBe('--:--');
    expect(formatDuration(-5)).toBe('--:--');
  });

  it('秒 → m:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(75)).toBe('1:15');
    expect(formatTime(3661)).toBe('1:01:01');
    expect(formatTime(null)).toBe('0:00');
  });
});

describe('formatBytes', () => {
  it('人类可读字节', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
    expect(formatBytes(null)).toBe('--');
  });
});

describe('formatBitrate / qualityLabel', () => {
  it('比特率', () => {
    expect(formatBitrate(320_000)).toBe('320 kbps');
    expect(formatBitrate(null)).toBe('');
    expect(formatBitrate(0)).toBe('');
  });

  it('音质标签（Hi-Res 判定：>48kHz 或 >24bit）', () => {
    expect(qualityLabel(44100, 16)).toBe('44.1kHz');
    expect(qualityLabel(96000, 24)).toBe('Hi-Res 96kHz/24bit');
    expect(qualityLabel(192000, 24)).toBe('Hi-Res 192kHz/24bit');
    expect(qualityLabel(null, null)).toBe('');
  });
});

describe('日期时间', () => {
  it('formatDateTime 含年份', () => {
    const s = formatDateTime('2026-12-07T08:30:00.000Z');
    expect(s).toContain('2026');
    expect(formatDateTime(null)).toBe('--');
  });

  it('formatRelative 近期时间', () => {
    const now = Date.now();
    expect(formatRelative(new Date(now - 10_000).toISOString())).toBe('刚刚');
    expect(formatRelative(new Date(now - 5 * 60_000).toISOString())).toBe('5 分钟前');
    expect(formatRelative(new Date(now - 3 * 3600_000).toISOString())).toBe('3 小时前');
    expect(formatRelative(new Date(now - 3 * 86400_000).toISOString())).toBe('3 天前');
  });
});

describe('formatTotalDuration / formatUptimeSafe', () => {
  it('总时长', () => {
    expect(formatTotalDuration(0)).toBe('0 分钟');
    expect(formatTotalDuration(45 * 60_000)).toBe('45 分钟');
    expect(formatTotalDuration(3 * 3600_000 + 25 * 60_000)).toBe('3 小时 25 分钟');
    expect(formatTotalDuration(2 * 3600_000)).toBe('2 小时');
  });

  it('运行时间', () => {
    expect(formatUptimeSafe(90)).toBe('1 分钟');
    expect(formatUptimeSafe(3600 + 60)).toBe('1 小时 1 分');
    expect(formatUptimeSafe(86400 * 2 + 3600)).toBe('2 天 1 小时');
    expect(formatUptimeSafe(null)).toBe('--');
  });
});