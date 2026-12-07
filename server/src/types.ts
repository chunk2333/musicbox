/** API DTO 类型（与服务端路由、前端共享的契约） */

export type TrackFormat = 'mp3' | 'flac';
export type PlayStatus = 'ok' | 'pending_review' | 'missing_file';
export type LyricSource = 'embedded' | 'manual';

export interface TrackDto {
  id: number;
  title: string;
  /** 原始标签歌名（可能为 null，显示时用文件名兜底） */
  titleFromTags: boolean;
  artistId: number | null;
  artistName: string | null;
  albumId: number | null;
  albumTitle: string | null;
  albumYear: number | null;
  trackNo: number | null;
  discNo: number | null;
  credits: string | null;
  durationMs: number | null;
  format: TrackFormat;
  sampleRate: number | null;
  bitsPerSample: number | null;
  bitrate: number | null;
  sizeBytes: number;
  hasCover: boolean;
  hasLyrics: boolean;
  lyricSource: LyricSource | null;
  playStatus: PlayStatus;
  libraryPath: string;
  originalFilename: string | null;
  createdAt: string;
}

export interface AlbumDto {
  id: number;
  title: string;
  artistId: number | null;
  artistName: string | null;
  year: number | null;
  trackCount: number;
  totalDurationMs: number;
  hasCover: boolean;
  createdAt: string;
}

export interface ArtistDto {
  id: number;
  name: string;
  albumCount: number;
  trackCount: number;
  hasCover: boolean;
}

export interface PlaylistDto {
  id: number;
  title: string;
  description: string | null;
  trackCount: number;
  hasCover: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistItemDto extends TrackDto {
  position: number;
}

export type ImportJobKind = 'upload' | 'scan';
export type ImportJobStatus = 'running' | 'done' | 'failed' | 'interrupted';

export interface ImportJobDto {
  id: number;
  kind: ImportJobKind;
  source: string | null;
  status: ImportJobStatus;
  stats: Record<string, unknown> | null;
  log: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export type SuggestionField = 'title' | 'artist' | 'album' | 'cover';
export type SuggestionStatus = 'pending' | 'accepted' | 'dismissed';

export interface SuggestionDto {
  id: number;
  trackId: number;
  trackTitle: string;
  trackArtist: string | null;
  field: SuggestionField;
  suggestedValue: string;
  source: 'musicbrainz' | 'cover-art-archive';
  status: SuggestionStatus;
  extra: Record<string, unknown> | null;
  createdAt: string;
}

export interface DiskStats {
  totalBytes: number;
  freeBytes: number;
  freePct: number;
}

export interface StatsDto {
  tracks: number;
  albums: number;
  artists: number;
  totalDurationMs: number;
  libraryBytes: number;
  tracksOk: number;
  tracksPending: number;
  tracksMissing: number;
  suggestionsPending: number;
  disk: DiskStats;
  dbBytes: number;
  memRssBytes: number;
  uptimeSec: number;
  activeStreams: number;
  nodeVersion: string;
  version: string;
  recentJobs: ImportJobDto[];
}

export interface ScanItem {
  path: string;
  sizeBytes: number;
  status: 'new' | 'duplicate' | 'unsupported' | 'error';
  reason?: string;
  format?: TrackFormat;
  hash?: string;
  existingTrackId?: number;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
}

export interface ScanPreview {
  scanId: string;
  jobId: number;
  items: ScanItem[];
  summary: {
    total: number;
    new: number;
    duplicate: number;
    unsupported: number;
    error: number;
  };
}

export interface IngestResult {
  status: 'imported' | 'duplicate' | 'rejected' | 'failed';
  code?: string;
  reason?: string;
  trackId?: number;
  libraryPath?: string;
  title?: string;
}

export interface ServiceHealth {
  ok: boolean | null;
  lastError?: string;
  lastAt?: string;
}