/** SHA-256 内容哈希（去重键，设计文档 §7.1）。流式计算，避免大文件占用内存。 */
import crypto from 'node:crypto';
import fs from 'node:fs';

export function hashFileSha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function sha256Hex(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function randomId(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
}