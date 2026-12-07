/**
 * 目录扫描（设计文档 §6.1）：扫描目录配置 → 手动触发 → 结果预览 → 确认入库 → 历史日志。
 * 复制语义：原目录文件保持不动，平台只读取。
 */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { nowIso } from '../db.js';
import { getSettings, setSettings } from '../settings.js';
import { badRequest, notFound } from '../errors.js';
import { logAudit } from '../logger.js';
import { randomId } from '../lib/hash.js';
import { assertReadableDir, buildScanPreview, summarizeScan } from '../lib/scan.js';
import { checkDiskSpace, formatBytes } from '../lib/ingest.js';
import type { ScanItem } from '../types.js';

export async function adminScanRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  // 扫描目录配置
  app.get('/scan/dirs', async () => {
    return { dirs: getSettings(db).scanDirs };
  });

  app.put<{ Body: { dirs?: unknown } }>('/scan/dirs', async (req) => {
    const dirsRaw = req.body?.dirs;
    if (!Array.isArray(dirsRaw) || dirsRaw.some((d) => typeof d !== 'string')) {
      throw badRequest('dirs 必须是字符串数组', 'invalid_dirs');
    }
    const dirs = (dirsRaw as string[]).map((d) => d.trim()).filter(Boolean);
    for (const dir of dirs) {
      const check = assertReadableDir(dir);
      if (!check.ok) throw badRequest(check.reason ?? '目录不可用', 'invalid_dir');
    }
    const deduped = [...new Set(dirs)];
    setSettings(db, { scanDirs: deduped });
    logAudit(ctx.logger, 'scan.dirs_updated', { dirs: deduped });
    return { dirs: deduped };
  });

  // 扫描预览（先预览后入库，§6.1）
  app.post<{ Body: { dirs?: string[] } }>('/scan/preview', async (req) => {
    const bodyDirs = Array.isArray(req.body?.dirs) ? (req.body!.dirs as string[]).filter((d) => typeof d === 'string') : null;
    const dirs = bodyDirs && bodyDirs.length ? bodyDirs : getSettings(db).scanDirs;
    if (dirs.length === 0) throw badRequest('尚未配置扫描目录', 'no_dirs');
    for (const dir of dirs) {
      const check = assertReadableDir(dir);
      if (!check.ok) throw badRequest(check.reason ?? '目录不可用', 'invalid_dir');
    }

    const items = await buildScanPreview(db, dirs, { skipPrefixes: [ctx.cfg.libraryDir] });
    const summary = summarizeScan(items);

    const jobInfo = db
      .prepare("INSERT INTO import_jobs (kind, source, status, stats_json, created_at) VALUES ('scan', ?, 'running', ?, ?)")
      .run(dirs.join(','), JSON.stringify({ phase: 'preview', summary }), nowIso());
    const jobId = Number(jobInfo.lastInsertRowid);
    // 预览本身是已完成的操作：标记 done，避免仪表盘出现"进行中"幽灵任务
    // （确认入库时会以入库统计覆盖同一任务）
    db.prepare("UPDATE import_jobs SET status = 'done', finished_at = ? WHERE id = ?").run(nowIso(), jobId);

    const scanId = `scan-${randomId(8)}`;
    ctx.scanStates.set(scanId, { items, jobId, createdAt: Date.now() });
    // 预览状态过多时清理最旧的
    if (ctx.scanStates.size > 20) {
      const oldest = [...ctx.scanStates.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
      if (oldest) ctx.scanStates.delete(oldest[0]);
    }

    logAudit(ctx.logger, 'scan.preview', { jobId, dirs, summary });
    return { scanId, jobId, items, summary };
  });

  // 确认入库
  app.post<{ Body: { scanId?: string; paths?: string[] } }>('/scan/import', async (req) => {
    const scanId = String(req.body?.scanId ?? '');
    const state = ctx.scanStates.get(scanId);
    if (!state) throw notFound('扫描预览不存在或已过期，请重新预览', 'scan_expired');

    const wantedPaths = Array.isArray(req.body?.paths) ? new Set(req.body!.paths as string[]) : null;
    const targets = state.items.filter(
      (item) => item.status === 'new' && (!wantedPaths || wantedPaths.has(item.path)),
    );
    if (targets.length === 0) {
      throw badRequest('没有可入库的文件（仅"将新增"的文件可入库）', 'nothing_to_import');
    }

    // 磁盘预检（复制语义：需要 1× 文件大小）
    const totalBytes = targets.reduce((sum, t) => sum + t.sizeBytes, 0);
    const disk = await checkDiskSpace(ctx.cfg.libraryDir, totalBytes + 64 * 1024 * 1024);
    if (!disk.ok) {
      throw badRequest(
        `磁盘空间不足：需要约 ${formatBytes(totalBytes)}，剩余 ${formatBytes(disk.freeBytes)}`,
        'disk_full',
      );
    }

    const results: Array<{ path: string; status: string; reason?: string; trackId?: number }> = [];
    let imported = 0;
    let failed = 0;
    for (const item of targets) {
      try {
        const res = await ctx.ingest.ingestFile(item.path, {
          originalPath: item.path,
          originalFilename: item.path.split('/').pop(),
        });
        if (res.status === 'imported') imported += 1;
        else if (res.status === 'failed') failed += 1;
        results.push({ path: item.path, status: res.status, reason: res.reason, trackId: res.trackId });
      } catch (err) {
        failed += 1;
        results.push({ path: item.path, status: 'failed', reason: (err as Error).message });
      }
    }

    const stats = {
      phase: 'import',
      total: targets.length,
      imported,
      failed,
      duplicateSkipped: targets.length - imported - failed,
      results,
    };
    db.prepare('UPDATE import_jobs SET status = ?, stats_json = ?, finished_at = ? WHERE id = ?').run(
      failed > 0 && imported === 0 ? 'failed' : 'done',
      JSON.stringify(stats),
      nowIso(),
      state.jobId,
    );
    ctx.scanStates.delete(scanId);
    logAudit(ctx.logger, 'scan.import', { jobId: state.jobId, imported, failed });
    return { jobId: state.jobId, ...stats };
  });

  // 扫描历史
  app.get('/scan/history', async (req) => {
    const q = req.query as Record<string, unknown>;
    const limitRaw = Number(q.limit ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 200) : 50;
    const rows = db
      .prepare("SELECT * FROM import_jobs WHERE kind = 'scan' ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        kind: r.kind,
        source: r.source,
        status: r.status,
        stats: r.stats_json ? JSON.parse(String(r.stats_json)) : null,
        log: r.log,
        createdAt: r.created_at,
        finishedAt: r.finished_at,
      })),
    };
  });
}