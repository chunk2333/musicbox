/** 数据库行 → API DTO 映射（routes 共用） */
import path from 'node:path';
import type { AlbumDto, ArtistDto, PlaylistDto, PlaylistItemDto, TrackDto } from '../types.js';

export interface TrackRow extends Record<string, unknown> {
  id: number;
  title: string | null;
  original_filename: string | null;
  artist_id: number | null;
  artist_name: string | null;
  album_id: number | null;
  album_title: string | null;
  album_year: number | null;
  track_no: number | null;
  disc_no: number | null;
  credits: string | null;
  duration_ms: number | null;
  format: 'mp3' | 'flac';
  sample_rate: number | null;
  bits_per_sample: number | null;
  bitrate: number | null;
  size_bytes: number;
  cover_path: string | null;
  lyric_source: 'embedded' | 'manual' | null;
  lyric_path: string | null;
  play_status: 'ok' | 'pending_review' | 'missing_file';
  library_path: string;
  created_at: string;
}

export function rowToTrackDto(row: TrackRow): TrackDto {
  return {
    id: Number(row.id),
    // 歌名缺失用文件名兜底（§6.2）
    title: row.title ?? (row.original_filename ? path.parse(row.original_filename).name : '未知曲目'),
    titleFromTags: row.title !== null,
    artistId: row.artist_id === null ? null : Number(row.artist_id),
    artistName: row.artist_name ?? null,
    albumId: row.album_id === null ? null : Number(row.album_id),
    albumTitle: row.album_title ?? null,
    albumYear: row.album_year === null ? null : Number(row.album_year),
    trackNo: row.track_no === null ? null : Number(row.track_no),
    discNo: row.disc_no === null ? null : Number(row.disc_no),
    credits: row.credits ?? null,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    format: row.format,
    sampleRate: row.sample_rate === null ? null : Number(row.sample_rate),
    bitsPerSample: row.bits_per_sample === null ? null : Number(row.bits_per_sample),
    bitrate: row.bitrate === null ? null : Number(row.bitrate),
    sizeBytes: Number(row.size_bytes),
    hasCover: row.cover_path !== null,
    hasLyrics: row.lyric_path !== null,
    lyricSource: row.lyric_source ?? null,
    playStatus: row.play_status,
    libraryPath: row.library_path,
    originalFilename: row.original_filename ?? null,
    createdAt: String(row.created_at),
  };
}

export const TRACK_SELECT = `
  SELECT t.*, a.name AS artist_name, al.title AS album_title, al.year AS album_year
  FROM tracks t
  LEFT JOIN artists a ON a.id = t.artist_id
  LEFT JOIN albums al ON al.id = t.album_id
`;

export interface AlbumRow extends Record<string, unknown> {
  id: number;
  title: string;
  artist_id: number | null;
  artist_name: string | null;
  year: number | null;
  cover_path: string | null;
  track_count: number;
  total_duration_ms: number;
  has_track_cover?: number | null;
  created_at: string;
}

export function rowToAlbumDto(row: AlbumRow): AlbumDto {
  return {
    id: Number(row.id),
    title: row.title,
    artistId: row.artist_id === null ? null : Number(row.artist_id),
    artistName: row.artist_name ?? null,
    year: row.year === null ? null : Number(row.year),
    trackCount: Number(row.track_count ?? 0),
    totalDurationMs: Number(row.total_duration_ms ?? 0),
    // 专辑封面议：专辑自身封面 或 首曲封面（与 /cover/album 接口一致）
    hasCover: row.cover_path !== null || row.has_track_cover !== null && row.has_track_cover !== undefined,
    createdAt: String(row.created_at),
  };
}

export const ALBUM_SELECT = `
  SELECT al.*, a.name AS artist_name,
    (SELECT COUNT(*) FROM tracks t WHERE t.album_id = al.id) AS track_count,
    (SELECT COALESCE(SUM(t.duration_ms), 0) FROM tracks t WHERE t.album_id = al.id) AS total_duration_ms,
    (SELECT 1 FROM tracks t2 WHERE t2.album_id = al.id AND t2.cover_path IS NOT NULL LIMIT 1) AS has_track_cover
  FROM albums al
  LEFT JOIN artists a ON a.id = al.artist_id
`;

export interface ArtistRow extends Record<string, unknown> {
  id: number;
  name: string;
  album_count: number;
  track_count: number;
  has_cover: number;
}

export function rowToArtistDto(row: ArtistRow): ArtistDto {
  return {
    id: Number(row.id),
    name: row.name,
    albumCount: Number(row.album_count ?? 0),
    trackCount: Number(row.track_count ?? 0),
    hasCover: Number(row.has_cover ?? 0) > 0,
  };
}

export const ARTIST_SELECT = `
  SELECT ar.*,
    (SELECT COUNT(*) FROM albums al WHERE al.artist_id = ar.id) AS album_count,
    (SELECT COUNT(*) FROM tracks t WHERE t.artist_id = ar.id) AS track_count,
    (SELECT 1 FROM albums al WHERE al.artist_id = ar.id AND al.cover_path IS NOT NULL LIMIT 1) AS cov1,
    (SELECT 1 FROM tracks t WHERE t.artist_id = ar.id AND t.cover_path IS NOT NULL LIMIT 1) AS cov2
  FROM artists ar
`;

export function artistHasCover(row: ArtistRow): boolean {
  return row.cov1 !== null && row.cov1 !== undefined ? Number(row.cov1) > 0 : Number(row.cov2 ?? 0) > 0;
}

export interface PlaylistRow extends Record<string, unknown> {
  id: number;
  title: string;
  description: string | null;
  cover_path: string | null;
  position: number;
  track_count: number;
  created_at: string;
  updated_at: string;
}

export function rowToPlaylistDto(row: PlaylistRow): PlaylistDto {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description ?? null,
    trackCount: Number(row.track_count ?? 0),
    hasCover: row.cover_path !== null,
    position: Number(row.position ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export const PLAYLIST_SELECT = `
  SELECT p.*, (SELECT COUNT(*) FROM shared_playlist_items i WHERE i.playlist_id = p.id) AS track_count
  FROM shared_playlists p
`;