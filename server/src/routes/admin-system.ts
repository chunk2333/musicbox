/**
 * 系统管理（设计文档 §6.4 第 7 项 + §11 可观测）：
 * 统计/仪表盘、设置、磁盘空间、一致性检查、任务历史、运行参数。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { badRequest } from '../errors.js';
import { getSettings, setSettings, passwordHash } from '../settings.js';
import { getStats, APP_VERSION } from '../lib/stats.js';
import { runConsistencyCheck } from '../lib/consistency.js';
import { logAudit } from '../logger.js';
import type { ImportJobDto } from '../types.js';

function mapJob(r: Record<string, unknown>): ImportJobDto {
  return {
    id: Number(r.id),
    kind: r.kind as ImportJobDto['kind'],
    source: (r.source as string) ?? null,
    status: r.status as ImportJobDto['status'],
    stats: r.stats_json ? (JSON.parse(String(r.stats_json)) as Record<string, unknown>) : null,
    log: (r.log as string) ?? null,
    createdAt: String(r.created_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  };
}

export async function adminSystemRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  // 仪表盘统计（§6.4 第 2 项）
  app.get('/stats', async () => {
    const recentRows = db.prepare('SELECT * FROM import_jobs ORDER BY id DESC LIMIT 8').all() as Array<Record<string, unknown>>;
    return getStats(db, ctx.cfg, {
      activeStreams: ctx.streamGate.active(),
      recentJobs: recentRows.map(mapJob),
    });
  });

  // 系统详情（§11 可观测）
  app.get('/system', async () => {
    let disk = { totalBytes: 0, freeBytes: 0, freePct: 0 };
    try {
      const st = await fs.promises.statfs(ctx.cfg.libraryDir);
      const totalBytes = Number(st.blocks) * Number(st.bsize);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      disk = { totalBytes, freeBytes, freePct: totalBytes > 0 ? (freeBytes / totalBytes) * 100 : 0 };
    } catch {
      /* ignore */
    }
    return {
      version: APP_VERSION,
      nodeVersion: process.version,
      uptimeSec: Math.round(process.uptime()),
      memRssBytes: process.memoryUsage().rss,
      activeStreams: ctx.streamGate.active(),
      sessions: ctx.sessions.count(),
      disk,
      paths: {
        home: ctx.cfg.home,
        db: ctx.cfg.dbPath,
        library: ctx.cfg.libraryDir,
        covers: ctx.cfg.coversDir,
        lyrics: ctx.cfg.lyricsDir,
        tmp: ctx.cfg.tmpDir,
      },
      suggestionStatus: ctx.suggest.status(),
    };
  });

  // 设置读取/更新（§6.4 第 7 项：运行参数）
  app.get('/settings', async () => {
    const s = getSettings(db);
    return { ...s, passwordSet: passwordHash(db) !== null };
  });

  app.put<{
    Body: {
      lanOnlyAdmin?: boolean;
      maxConcurrentStreams?: number;
      maxUploadMb?: number;
      diskWarnPct?: number;
      autoNextOnError?: boolean;
    };
  }>('/settings', async (req) => {
    const body = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (body.lanOnlyAdmin !== undefined) {
      if (typeof body.lanOnlyAdmin !== 'boolean') throw badRequest('lanOnlyAdmin 必须是布尔值');
      patch.lanOnlyAdmin = body.lanOnlyAdmin;
    }
    if (body.maxConcurrentStreams !== undefined) {
      const n = Number(body.maxConcurrentStreams);
      if (!Number.isFinite(n) || n < 1 || n > 32) throw badRequest('并发流限制必须是 1-32 之间的整数');
      patch.maxConcurrentStreams = Math.trunc(n);
    }
    if (body.maxUploadMb !== undefined) {
      const n = Number(body.maxUploadMb);
      if (!Number.isFinite(n) || n < 64 || n > 8192) throw badRequest('上传大小上限必须是 64-8192 MB 之间');
      patch.maxUploadMb = Math.trunc(n);
    }
    if (body.diskWarnPct !== undefined) {
      const n = Number(body.diskWarnPct);
      if (!Number.isFinite(n) || n < 1 || n > 50) throw badRequest('磁盘预警阈值必须是 1-50 之间');
      patch.diskWarnPct = Math.trunc(n);
    }
    if (body.autoNextOnError !== undefined) {
      if (typeof body.autoNextOnError !== 'boolean') throw badRequest('autoNextOnError 必须是布尔值');
      patch.autoNextOnError = body.autoNextOnError;
    }
    const updated = setSettings(db, patch);
    logAudit(ctx.logger, 'settings.update', { fields: Object.keys(patch) });
    return { ...updated, passwordSet: passwordHash(db) !== null };
  });

  // 一致性检查（§10：启动时 + 手动触发）
  app.post('/consistency/check', async () => {
    const report = await runConsistencyCheck(db, ctx.cfg);
    logAudit(ctx.logger, 'consistency.check', { ...report });
    return report;
  });

  // 任务历史（上传 + 扫描统一）
  app.get('/jobs', async (req) => {
    const q = req.query as Record<string, unknown>;
    const kind = q.kind ? String(q.kind) : null;
    const limitRaw = Number(q.limit ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 200) : 50;
    const rows =
      kind === 'upload' || kind === 'scan'
        ? db.prepare('SELECT * FROM import_jobs WHERE kind = ? ORDER BY id DESC LIMIT ?').all(kind, limit)
        : db.prepare('SELECT * FROM import_jobs ORDER BY id DESC LIMIT ?').all(limit);
    return { items: (rows as Array<Record<string, unknown>>).map(mapJob) };
  });
}