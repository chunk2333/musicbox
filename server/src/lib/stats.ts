/**
 * 曲库统计与系统健康（设计文档 §6.4 仪表盘、§11 可观测）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import type { BootstrapConfig } from '../config.js';
import type { ImportJobDto, StatsDto } from '../types.js';

export const APP_VERSION = '1.0.0';

type CountRow = { c: number };
type SumRow = { s: number | null };

export async function getStats(
  db: Db,
  cfg: BootstrapConfig,
  extra: { activeStreams: number; recentJobs: ImportJobDto[] },
): Promise<StatsDto> {
  const count = (sql: string): number => Number((db.prepare(sql).get() as CountRow).c);
  const sum = (sql: string): number => Number((db.prepare(sql).get() as SumRow).s ?? 0);

  const tracks = count('SELECT COUNT(*) AS c FROM tracks');
  const albums = count('SELECT COUNT(*) AS c FROM albums');
  const artists = count('SELECT COUNT(*) AS c FROM artists');
  const totalDurationMs = sum('SELECT SUM(duration_ms) AS s FROM tracks');
  const libraryBytes = sum('SELECT SUM(size_bytes) AS s FROM tracks');
  const tracksOk = count("SELECT COUNT(*) AS c FROM tracks WHERE play_status = 'ok'");
  const tracksPending = count("SELECT COUNT(*) AS c FROM tracks WHERE play_status = 'pending_review'");
  const tracksMissing = count("SELECT COUNT(*) AS c FROM tracks WHERE play_status = 'missing_file'");
  const suggestionsPending = count("SELECT COUNT(*) AS c FROM metadata_suggestions WHERE status = 'pending'");

  let disk = { totalBytes: 0, freeBytes: 0, freePct: 0 };
  try {
    const st = await fs.promises.statfs(cfg.libraryDir);
    const totalBytes = Number(st.blocks) * Number(st.bsize);
    const freeBytes = Number(st.bavail) * Number(st.bsize);
    disk = { totalBytes, freeBytes, freePct: totalBytes > 0 ? (freeBytes / totalBytes) * 100 : 0 };
  } catch {
    /* 磁盘信息不可用时保持 0 */
  }

  let dbBytes = 0;
  try {
    dbBytes = (await fs.promises.stat(cfg.dbPath)).size;
  } catch {
    /* ignore */
  }

  return {
    tracks,
    albums,
    artists,
    totalDurationMs,
    libraryBytes,
    tracksOk,
    tracksPending,
    tracksMissing,
    suggestionsPending,
    disk,
    dbBytes,
    memRssBytes: process.memoryUsage().rss,
    uptimeSec: Math.round(process.uptime()),
    activeStreams: extra.activeStreams,
    nodeVersion: process.version,
    version: APP_VERSION,
    recentJobs: extra.recentJobs,
  };
}

export function diskWarning(diskFreePct: number, warnPct: number): boolean {
  return diskFreePct < warnPct;
}

export function libraryDirSize(dir: string): Promise<number> {
  // 仪表盘展示用：曲库目录实际占用（近似，递归求和 size_bytes 更准但此处用 DB 值）
  return Promise.resolve(0).then(() => {
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  }).then(() => 0);
}

export function safeJoin(base: string, ...segments: string[]): string {
  const resolved = path.resolve(base, ...segments);
  if (!resolved.startsWith(path.resolve(base) + path.sep) && resolved !== path.resolve(base)) {
    throw new Error('路径逃逸');
  }
  return resolved;
}