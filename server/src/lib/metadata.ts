/**
 * 元数据自动提取（设计文档 §6.2 第一层）：music-metadata 读取内嵌标签。
 * 含格式双重校验（扩展名 + magic bytes，§9.5）。
 */
import { parseFile } from 'music-metadata';
import fs from 'node:fs';
import path from 'node:path';
import type { TrackFormat } from '../types.js';

export interface ExtractedCover {
  data: Buffer;
  mimeType: string;
  ext: string;
}

export interface ExtractedMetadata {
  title: string | null;
  /** 主歌手（多歌手取第一位） */
  artist: string | null;
  /** 原始多歌手术语文本（credits，§7.1 简化模型） */
  credits: string | null;
  album: string | null;
  year: number | null;
  trackNo: number | null;
  discNo: number | null;
  durationMs: number | null;
  sampleRate: number | null;
  bitsPerSample: number | null;
  /** 比特率（bps） */
  bitrate: number | null;
  format: TrackFormat;
  cover: ExtractedCover | null;
  /** 内嵌歌词文本（可能含 LRC 时间轴） */
  lyrics: string | null;
}

export function formatFromExtension(filename: string): TrackFormat | null {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.mp3') return 'mp3';
  if (ext === '.flac') return 'flac';
  return null;
}

/** magic bytes 校验：ID3 / MPEG 帧同步 → mp3；fLaC → flac */
export function sniffFormat(buf: Buffer): TrackFormat | null {
  if (buf.length >= 3 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3'; // "ID3"
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0) return 'mp3'; // MPEG audio sync
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === 'fLaC') return 'flac';
  return null;
}

export async function readHead(file: string, bytes = 4): Promise<Buffer> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function sniffImageMime(data: Buffer): { mime: string; ext: string } | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return { mime: 'image/png', ext: '.png' };
  if (data.length >= 12 && data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  if (data.length >= 6 && data.subarray(0, 6).toString('latin1').startsWith('GIF8')) return { mime: 'image/gif', ext: '.gif' };
  return null;
}

function pickCover(pictures: Array<{ data?: Buffer; mimeType?: string; picType?: number; format?: { image?: string } }>): ExtractedCover | null {
  if (!pictures || pictures.length === 0) return null;
  // 优先封面类型 3（Front cover），否则取第一张
  const pref =
    pictures.find((p) => p.picType === 3 && p.data && p.data.length > 0) ??
    pictures.find((p) => p.data && p.data.length > 0);
  if (!pref?.data) return null;
  // 以数据魔数为准（部分容器声明的 mimeType 不可靠）
  const sniffed = sniffImageMime(pref.data);
  if (sniffed) return { data: pref.data, mimeType: sniffed.mime, ext: sniffed.ext };
  let mime = pref.mimeType ?? '';
  if (!mime) {
    if (pref.format?.image === 'PNG') mime = 'image/png';
    else if (pref.format?.image === 'JPEG') mime = 'image/jpeg';
  }
  let ext = '.jpg';
  if (mime.includes('png')) ext = '.png';
  else if (mime.includes('webp')) ext = '.webp';
  else if (mime.includes('gif')) ext = '.gif';
  return { data: pref.data, mimeType: mime || 'image/jpeg', ext };
}

function splitMainArtist(credits: string | null): string | null {
  if (!credits) return null;
  const first = credits.split(/\s*;\s*|\s*,\s*|、/)[0];
  const trimmed = (first ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'string' ? parseInt(v, 10) : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 从 native 标签数据中提取内嵌歌词（best-effort）。
 * music-metadata 不直接映射 USLT/Vorbis LYRICS，需从原始帧/注释中读取：
 * - ID3：USLT 帧、TXXX:USLT / TXXX:lyrics 帧（ffmpeg 常见写法）
 * - FLAC：Vorbis 注释 lyrics / unsynced lyrics
 */
function extractNativeLyrics(native: unknown): string | null {
  const results: string[] = [];
  const visit = (obj: unknown, depth: number): void => {
    if (depth > 4 || obj === null || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (const item of obj) visit(item, depth + 1);
      return;
    }
    const rec = obj as Record<string, unknown>;
    const frameId = typeof rec.id === 'string' ? rec.id : '';
    if (/^(USLT|TXXX:USLT|TXXX:lyrics|TXXX:Lyrics|LYRICS)$/i.test(frameId)) {
      const v = rec.value;
      let text: string | null = null;
      if (typeof v === 'string') text = v;
      else if (v && typeof v === 'object') {
        const vo = v as Record<string, unknown>;
        if (typeof vo.text === 'string') text = vo.text;
        else if (typeof vo.lyrics === 'string') text = vo.lyrics;
      }
      if (text && text.trim()) results.push(text.trim());
    }
    for (const [key, value] of Object.entries(rec)) {
      if (typeof value === 'string' && /^(lyrics|unsynced[\s_-]?lyrics|lyrics-[a-z]{2,3})$/i.test(key) && value.trim()) {
        results.push(value.trim());
      } else if (value && typeof value === 'object') {
        visit(value, depth + 1);
      }
    }
  };
  visit(native, 0);
  // 去重（同一文本可能从多条路径读到）
  const unique = [...new Set(results)];
  return unique.length ? unique.join('\n') : null;
}

export async function extractMetadata(file: string, format: TrackFormat): Promise<ExtractedMetadata> {
  const mm = await parseFile(file, { duration: true } as never);
  const common = mm.common as unknown as Record<string, unknown>;
  const fmt = mm.format as unknown as Record<string, unknown>;

  const creditsRaw =
    (typeof common.artist === 'string' ? common.artist : null) ??
    (Array.isArray(common.artist) ? (common.artist as string[]).join('; ') : null);

  const lyricsRaw = common.lyrics;
  let lyrics: string | null = null;
  if (typeof lyricsRaw === 'string' && lyricsRaw.trim()) lyrics = lyricsRaw;
  else if (Array.isArray(lyricsRaw)) {
    const joined = (lyricsRaw as string[]).filter((l) => typeof l === 'string' && l.trim()).join('\n');
    if (joined.trim()) lyrics = joined;
  }
  if (!lyrics) {
    lyrics = extractNativeLyrics(mm.native);
  }

  const trackNoRaw = common.track as { no?: number | string } | undefined;
  const discNoRaw = common.disc as { no?: number | string } | undefined;

  const durationSec = typeof fmt.duration === 'number' ? fmt.duration : null;

  return {
    title: typeof common.title === 'string' && common.title.trim() ? common.title.trim() : null,
    artist: splitMainArtist(creditsRaw),
    credits: creditsRaw,
    album: typeof common.album === 'string' && common.album.trim() ? common.album.trim() : null,
    year: toIntOrNull(common.year ?? common.originalYear),
    trackNo: toIntOrNull(trackNoRaw?.no),
    discNo: toIntOrNull(discNoRaw?.no),
    durationMs: durationSec !== null ? Math.round(durationSec * 1000) : null,
    sampleRate: toIntOrNull(fmt.sampleRate),
    bitsPerSample:
      toIntOrNull(fmt.bitsPerSample) ?? toIntOrNull(fmt.bitDepth) ?? toIntOrNull(common.bitDepth) ?? null,
    bitrate: toIntOrNull(fmt.bitRate),
    format,
    cover: pickCover((common.picture ?? []) as never[]),
    lyrics,
  };
}

/** 文件是否存在且非空 */
export async function statFile(file: string): Promise<fs.Stats | null> {
  try {
    const st = await fs.promises.stat(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}