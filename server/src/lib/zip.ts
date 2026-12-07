/**
 * 专辑 zip 解压（设计文档 §9.5 上传安全）：
 * - 防目录穿越（zip slip）：拒绝绝对路径与 ".." 逃逸；
 * - 解压总量限制，防 zip 炸弹；
 * - 纯进程内解析（yauzl），不调用外部 shell。
 */
import fs from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';

export interface ZipExtractEntry {
  name: string;
  outPath?: string;
  status: 'extracted' | 'skipped' | 'blocked' | 'error';
  reason?: string;
}

export interface ZipExtractResult {
  entries: ZipExtractEntry[];
  /** 成功解压到磁盘的文件（绝对路径） */
  files: string[];
  totalBytes: number;
}

export const ZIP_MAX_TOTAL_BYTES = 4 * 1024 * 1024 * 1024; // 4GB 解压上限
export const ZIP_MAX_ENTRIES = 5000;

function isSafeRelative(relPath: string): boolean {
  if (!relPath) return false;
  if (path.isAbsolute(relPath)) return false;
  if (relPath.includes('\0')) return false;
  const normalized = path.normalize(relPath);
  if (normalized.startsWith('..') || path.isAbsolute(normalized)) return false;
  return true;
}

export async function isZipFile(file: string): Promise<boolean> {
  try {
    const fh = await fs.promises.open(file, 'r');
    try {
      const buf = Buffer.alloc(4);
      const { bytesRead } = await fh.read(buf, 0, 4, 0);
      return bytesRead >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

/** 安全解压 zip 到 destDir（保留内部目录结构） */
export function extractZipSafe(zipPath: string, destDir: string): Promise<ZipExtractResult> {
  return new Promise((resolve, reject) => {
    const entries: ZipExtractEntry[] = [];
    const files: string[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (err: Error | null): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve({ entries, files, totalBytes });
    };

    fs.mkdirSync(destDir, { recursive: true });

    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr) return finish(openErr);

      // yauzl 对不安全条目（../ 逃逸、绝对路径）会直接抛 'error' 事件并自动关闭，
      // 必须在此 reject，否则 Promise 永不结束（调用方挂起）。
      zipfile.on('error', (err: Error) => {
        finish(err);
      });

      const nextEntry = (): void => {
        if (settled) return;
        zipfile.readEntry();
      };

      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (settled) return;
        if (entries.length >= ZIP_MAX_ENTRIES) {
          entries.push({ name: entry.fileName, status: 'blocked', reason: `条目数超过上限 ${ZIP_MAX_ENTRIES}` });
          nextEntry();
          return;
        }
        const rel = entry.fileName;
        if (rel.endsWith('/') || rel.endsWith('\\')) {
          entries.push({ name: rel, status: 'skipped', reason: '目录' });
          nextEntry();
          return;
        }
        if (!isSafeRelative(rel)) {
          entries.push({ name: rel, status: 'blocked', reason: '不安全的 zip 条目路径（目录穿越防护）' });
          nextEntry();
          return;
        }
        const uncompressed = Number(entry.uncompressedSize);
        if (!Number.isFinite(uncompressed) || totalBytes + uncompressed > ZIP_MAX_TOTAL_BYTES) {
          entries.push({ name: rel, status: 'blocked', reason: '解压总量超过上限（疑似 zip 炸弹）' });
          nextEntry();
          return;
        }
        totalBytes += uncompressed;

        const outPath = path.join(destDir, rel);
        // 双重确认：解析后的真实路径仍在 destDir 内
        const resolvedOut = path.resolve(outPath);
        const resolvedDest = path.resolve(destDir);
        if (!resolvedOut.startsWith(resolvedDest + path.sep)) {
          entries.push({ name: rel, status: 'blocked', reason: '不安全的输出路径' });
          nextEntry();
          return;
        }

        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (settled) return;
          if (streamErr) {
            entries.push({ name: rel, status: 'error', reason: `读取失败：${streamErr.message}` });
            nextEntry();
            return;
          }
          const writeStream = fs.createWriteStream(outPath);
          writeStream.on('error', (err) => {
            entries.push({ name: rel, status: 'error', reason: `写入失败：${err.message}` });
            nextEntry();
          });
          writeStream.on('finish', () => {
            if (settled) return;
            entries.push({ name: rel, outPath, status: 'extracted' });
            files.push(outPath);
            nextEntry();
          });
          readStream!.pipe(writeStream);
        });
      });

      zipfile.on('end', () => finish(null));

      // lazyEntries 模式：必须手动启动第一个条目的读取
      nextEntry();
    });
  });
}