/**
 * SQLite（Node 内置 node:sqlite，零原生依赖）schema 与设置读写。
 * 表结构对应设计文档 §7.1；实现细节调整不改变语义。
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS artists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort_name TEXT NOT NULL,
  norm_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS albums (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  artist_id INTEGER REFERENCES artists(id),
  year INTEGER,
  cover_path TEXT,
  norm_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(artist_id);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_hash TEXT NOT NULL UNIQUE,
  library_path TEXT NOT NULL,
  original_filename TEXT,
  original_path TEXT,
  title TEXT,
  artist_id INTEGER REFERENCES artists(id),
  album_id INTEGER REFERENCES albums(id),
  track_no INTEGER,
  disc_no INTEGER,
  credits TEXT,
  duration_ms INTEGER,
  format TEXT NOT NULL CHECK (format IN ('mp3','flac')),
  sample_rate INTEGER,
  bits_per_sample INTEGER,
  bitrate INTEGER,
  size_bytes INTEGER NOT NULL,
  cover_path TEXT,
  lyric_source TEXT CHECK (lyric_source IN ('embedded','manual')),
  lyric_path TEXT,
  play_status TEXT NOT NULL DEFAULT 'ok' CHECK (play_status IN ('ok','pending_review','missing_file')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album_id);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist_id);
CREATE INDEX IF NOT EXISTS idx_tracks_status ON tracks(play_status);

CREATE TABLE IF NOT EXISTS shared_playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  cover_path TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shared_playlist_items (
  playlist_id INTEGER NOT NULL REFERENCES shared_playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_spl_track ON shared_playlist_items(track_id);

CREATE TABLE IF NOT EXISTS metadata_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('title','artist','album','cover')),
  suggested_value TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('musicbrainz','cover-art-archive')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','dismissed')),
  extra_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_suggestions_status ON metadata_suggestions(status);
CREATE INDEX IF NOT EXISTS idx_suggestions_track ON metadata_suggestions(track_id);

CREATE TABLE IF NOT EXISTS import_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('upload','scan')),
  source TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed','interrupted')),
  stats_json TEXT,
  log TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_kind ON import_jobs(kind, id);

-- 增量扫描缓存：路径 + size + mtime 未变且哈希已知时跳过重新哈希
CREATE TABLE IF NOT EXISTS scan_cache (
  path TEXT PRIMARY KEY,
  size_bytes INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  file_hash TEXT,
  seen_at TEXT NOT NULL
);
`;

export function openDb(dbPath: string): Db {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function getSettingJson<T>(db: Db, key: string, fallback: T): T {
  const raw = getSetting(db, key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/** 服务重启后：running 任务标记为 interrupted（§10） */
export function markRunningJobsInterrupted(db: Db): number {
  const info = db
    .prepare(
      "UPDATE import_jobs SET status = 'interrupted', finished_at = ? WHERE status = 'running'",
    )
    .run(nowIso());
  return Number(info.changes);
}