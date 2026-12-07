/** 前端 DTO 类型（与后端 server/src/types.ts 契约一致） */

export type TrackFormat = 'mp3' | 'flac';
export type PlayStatus = 'ok' | 'pending_review' | 'missing_file';
export type LyricSource = 'embedded' | 'manual';

export interface TrackDto {
  id: number;
  title: string;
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

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface SearchResults {
  query: string;
  tracks: TrackDto[];
  albums: AlbumDto[];
  artists: ArtistDto[];
}

export interface DiskStats {
  totalBytes: number;
  freeBytes: number;
  freePct: number;
}

export interface ImportJobDto {
  id: number;
  kind: 'upload' | 'scan';
  source: string | null;
  status: 'running' | 'done' | 'failed' | 'interrupted';
  stats: Record<string, unknown> | null;
  log: string | null;
  createdAt: string;
  finishedAt: string | null;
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
  summary: { total: number; new: number; duplicate: number; unsupported: number; error: number };
}

export interface SuggestionDto {
  id: number;
  track_id: number;
  track_title: string;
  original_filename: string | null;
  artist_name: string | null;
  field: 'title' | 'artist' | 'album' | 'cover';
  suggested_value: string;
  source: 'musicbrainz' | 'cover-art-archive';
  status: 'pending' | 'accepted' | 'dismissed';
  extra: Record<string, unknown> | null;
  created_at: string;
}

export interface RuntimeSettings {
  lanOnlyAdmin: boolean;
  maxConcurrentStreams: number;
  maxUploadMb: number;
  diskWarnPct: number;
  autoNextOnError: boolean;
  scanDirs: string[];
  passwordSet?: boolean;
}

export interface PublicConfig {
  autoNextOnError: boolean;
  version: string;
}

export interface SessionInfo {
  authenticated: boolean;
  needsSetup: boolean;
  lanOnlyAdmin: boolean;
  version: string;
}

export interface AdminSystemInfo {
  version: string;
  nodeVersion: string;
  uptimeSec: number;
  memRssBytes: number;
  activeStreams: number;
  sessions: number;
  disk: DiskStats;
  paths: Record<string, string>;
  suggestionStatus: {
    musicbrainz: { ok: boolean | null; lastError?: string; lastAt?: string };
    coverArtArchive: { ok: boolean | null; lastError?: string; lastAt?: string };
    queueLength: number;
    running: boolean;
  };
}

export interface UploadResponse {
  jobId: number;
  total: number;
  imported: number;
  duplicate: number;
  rejected: number;
  failed: number;
  totalBytes: number;
  results: Array<{
    filename: string;
    status: 'imported' | 'duplicate' | 'rejected' | 'failed';
    code?: string;
    reason?: string;
    trackId?: number;
  }>;
}