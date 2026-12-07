/**
 * Web 上传（设计文档 §6.1）：单文件/多文件/专辑 zip。
 * 流程：暂存（流式写盘 + 大小限制）→ 格式校验 → 元数据 → 哈希去重 → 复制入库 → 清理暂存。
 * 失败项逐条给出原因；zip 解压防目录穿越（§9.5）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { nowIso } from '../db.js';
import { getSettings } from '../settings.js';
import { logAudit } from '../logger.js';
import { randomId } from '../lib/hash.js';
import { sanitizeName } from '../lib/filenames.js';
import { extractZipSafe, isZipFile } from '../lib/zip.js';
import { formatFromExtension } from '../lib/metadata.js';
import type { IngestResult } from '../types.js';

interface UploadResult {
  filename: string;
  status: 'imported' | 'duplicate' | 'rejected' | 'failed';
  code?: string;
  reason?: string;
  trackId?: number;
}

export async function adminUploadRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  app.post('/upload', async (req, reply) => {
    const settings = getSettings(db);
    const maxBytes = settings.maxUploadMb * 1024 * 1024;

    // 任务记录（§7.1 import_jobs）
    const jobInfo = db
      .prepare("INSERT INTO import_jobs (kind, source, status, created_at) VALUES ('upload', ?, 'running', ?)")
      .run(`upload:${randomId(6)}`, nowIso());
    const jobId = Number(jobInfo.lastInsertRowid);

    const results: UploadResult[] = [];
    let totalBytes = 0;

    const parts = req.files();
    for await (const part of parts) {
      if (part.type !== 'file') continue;
      const originalName = part.filename ?? `file-${randomId(4)}`;
      const tmpName = `${jobId}-${randomId(6)}-${sanitizeName(originalName, 80)}`;
      const tmpPath = path.join(ctx.cfg.tmpDir, tmpName);
      fs.mkdirSync(ctx.cfg.tmpDir, { recursive: true });

      // 流式写盘 + 动态大小校验（设置可在运行期调整）
      let written = 0;
      let tooLarge = false;
      try {
        await pipelineToDisk(part.file, tmpPath, maxBytes, (n) => {
          written = n;
          if (n > maxBytes) tooLarge = true;
        });
      } catch (err) {
        await safeUnlink(tmpPath);
        if (tooLarge) {
          results.push({
            filename: originalName,
            status: 'rejected',
            code: 'too_large',
            reason: `文件超过大小上限 ${settings.maxUploadMb}MB`,
          });
        } else {
          results.push({
            filename: originalName,
            status: 'failed',
            code: 'write_error',
            reason: `暂存写入失败：${(err as Error).message}`,
          });
        }
        continue;
      }
      totalBytes += written;

      try {
        const ext = path.extname(originalName).toLowerCase();
        if (ext === '.zip') {
          results.push(...(await handleZip(tmpPath, originalName, jobId, ctx)));
        } else {
          const res = await ctx.ingest.ingestFile(tmpPath, {
            originalPath: originalName,
            originalFilename: originalName,
            // 上传场景：暂存已占 1×，复制入库前预检 2×（§10）
            diskReserveBytes: written * 2,
          });
          results.push({
            filename: originalName,
            status: res.status,
            code: res.code,
            reason: res.reason,
            trackId: res.trackId,
          });
        }
      } catch (err) {
        results.push({ filename: originalName, status: 'failed', code: 'unexpected', reason: (err as Error).message });
      } finally {
        await safeUnlink(tmpPath);
      }
    }

    const summary = {
      total: results.length,
      imported: results.filter((r) => r.status === 'imported').length,
      duplicate: results.filter((r) => r.status === 'duplicate').length,
      rejected: results.filter((r) => r.status === 'rejected').length,
      failed: results.filter((r) => r.status === 'failed').length,
      totalBytes,
      results,
    };
    const jobStatus = summary.failed > 0 && summary.imported === 0 && summary.duplicate === 0 ? 'failed' : 'done';
    db.prepare('UPDATE import_jobs SET status = ?, stats_json = ?, finished_at = ? WHERE id = ?').run(
      jobStatus,
      JSON.stringify(summary),
      nowIso(),
      jobId,
    );
    logAudit(ctx.logger, 'upload.batch', { jobId, ...{ ...summary, results: undefined } });

    return { jobId, ...summary };
  });

  // 上传任务历史
  app.get('/upload/jobs', async (req) => {
    const q = req.query as Record<string, unknown>;
    const limitRaw = Number(q.limit ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 200) : 50;
    const rows = db
      .prepare("SELECT * FROM import_jobs WHERE kind = 'upload' ORDER BY id DESC LIMIT ?")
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

async function pipelineToDisk(
  source: import('node:stream').Readable,
  dest: string,
  maxBytes: number,
  onBytes: (n: number) => void,
): Promise<void> {
  // 注意：必须使用 node:stream/promises 的 pipeline（Promise 版）；
  // node:stream 的 pipeline 是回调版，最后一个参数须为函数，误用会抛错且流不销毁。
  const { pipeline } = await import('node:stream/promises');
  const { Transform } = await import('node:stream');
  const out = fs.createWriteStream(dest);
  let written = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      onBytes(written);
      if (written > maxBytes) {
        cb(new Error(`文件超过大小上限 ${maxBytes} 字节`));
        return;
      }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(source, counter, out);
  } catch (err) {
    // 确保所有流被销毁，避免 multipart 迭代器挂起
    source.destroy();
    counter.destroy();
    out.destroy();
    throw err;
  }
}

async function handleZip(tmpZipPath: string, zipName: string, jobId: number, ctx: AppContext): Promise<UploadResult[]> {
  const results: UploadResult[] = [];
  const validZip = await isZipFile(tmpZipPath);
  if (!validZip) {
    return [{ filename: zipName, status: 'rejected', code: 'invalid_zip', reason: '不是有效的 zip 文件' }];
  }
  const extractDir = path.join(ctx.cfg.tmpDir, `zip-${jobId}-${randomId(6)}`);
  try {
    const extracted = await extractZipSafe(tmpZipPath, extractDir);
    const blocked = extracted.entries.filter((e) => e.status === 'blocked');
    for (const b of blocked) {
      results.push({ filename: `${zipName}::${b.name}`, status: 'rejected', code: 'zip_blocked', reason: b.reason });
    }
    // 解压产物中逐首处理（保留内部相对路径备查）
    for (const file of extracted.files) {
      const rel = path.relative(extractDir, file);
      const innerExt = formatFromExtension(file);
      if (!innerExt) continue; // 非音乐文件忽略
      const res = await ctx.ingest.ingestFile(file, {
        originalPath: `${zipName}/${rel}`,
        originalFilename: path.basename(file),
        diskReserveBytes: fs.statSync(file).size * 2,
      });
      results.push({
        filename: `${zipName}::${rel}`,
        status: res.status,
        code: res.code,
        reason: res.reason,
        trackId: res.trackId,
      });
    }
    if (extracted.files.length === 0 && blocked.length === 0) {
      results.push({ filename: zipName, status: 'rejected', code: 'empty_zip', reason: 'zip 中没有可处理的音乐文件' });
    }
  } catch (err) {
    results.push({ filename: zipName, status: 'failed', code: 'zip_error', reason: `zip 解压失败：${(err as Error).message}` });
  } finally {
    await fs.promises.rm(extractDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return results;
}

async function safeUnlink(p: string): Promise<void> {
  try {
    await fs.promises.unlink(p);
  } catch {
    /* ignore */
  }
}