/**
 * 一致性检查（设计文档 §10）：磁盘文件被外部删除/移动 → 标记 missing_file，
 * 前台不可播放并提示；文件恢复后重算状态。启动时 + 管理员手动触发。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db.js';
import { nowIso } from '../db.js';
import type { BootstrapConfig } from '../config.js';
import { recomputePlayStatus } from './ingest.js';

export interface ConsistencyReport {
  checked: number;
  missing: number;
  restored: number;
  missingTrackIds: number[];
}

export async function runConsistencyCheck(db: Db, cfg: BootstrapConfig): Promise<ConsistencyReport> {
  const rows = db.prepare('SELECT id, library_path, play_status FROM tracks').all() as Array<{
    id: number;
    library_path: string;
    play_status: string;
  }>;
  const report: ConsistencyReport = { checked: rows.length, missing: 0, restored: 0, missingTrackIds: [] };

  for (const row of rows) {
    const abs = path.join(cfg.libraryDir, row.library_path);
    let exists = false;
    try {
      await fs.promises.access(abs, fs.constants.R_OK);
      exists = true;
    } catch {
      exists = false;
    }
    if (!exists && row.play_status !== 'missing_file') {
      db.prepare("UPDATE tracks SET play_status = 'missing_file', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
      report.missing += 1;
      report.missingTrackIds.push(row.id);
    } else if (exists && row.play_status === 'missing_file') {
      db.prepare("UPDATE tracks SET play_status = 'ok', updated_at = ? WHERE id = ?").run(nowIso(), row.id);
      recomputePlayStatus(db, row.id);
      report.restored += 1;
    }
  }
  return report;
}