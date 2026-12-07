/** 显示格式化工具 */

/** 毫秒 → "m:ss" 或 "h:mm:ss" */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '--:--';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 秒 → "m:ss"（进度条用） */
export function formatTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '0:00';
  return formatDuration(sec * 1000);
}

/** 字节 → 人类可读 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '--';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** 比特率（bps）→ "320 kbps" */
export function formatBitrate(bitrate: number | null | undefined): string {
  if (!bitrate || bitrate <= 0) return '';
  return `${Math.round(bitrate / 1000)} kbps`;
}

/** 采样率/位深 → 音质标签（Hi-Res 判定：>48kHz 或 >24bit） */
export function qualityLabel(
  sampleRate: number | null | undefined,
  bitsPerSample: number | null | undefined,
): string {
  if (!sampleRate) return '';
  const isHiRes = sampleRate > 48000 || (bitsPerSample !== null && bitsPerSample !== undefined && bitsPerSample > 24);
  if (isHiRes) {
    return bitsPerSample ? `Hi-Res ${sampleRate / 1000}kHz/${bitsPerSample}bit` : `Hi-Res ${sampleRate / 1000}kHz`;
  }
  return `${sampleRate / 1000}kHz`;
}

/** ISO 时间 → 本地 "YYYY-MM-DD HH:mm"（Asia/Shanghai 由浏览器时区决定） */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 相对时间（"3 分钟前"） */
export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return '--';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '--';
  const diff = Date.now() - d;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return formatDateTime(iso);
}

/** 总时长（毫秒）→ "3 小时 25 分钟" / "45 分钟" */
export function formatTotalDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '0 分钟';
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  return `${totalMin} 分钟`;
}

/** 运行秒数 → "3 天 2 小时" / "45 分钟" */
export function formatUptimeSafe(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '--';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}