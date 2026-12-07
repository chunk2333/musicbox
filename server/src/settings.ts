/**
 * 运行期设置（settings 表为唯一真相源；config.json 仅用于首次启动播种）。
 */
import type { Db } from './db.js';
import { getSetting, getSettingJson, setSetting } from './db.js';
import type { ConfigFile } from './config.js';

export interface RuntimeSettings {
  lanOnlyAdmin: boolean;
  maxConcurrentStreams: number;
  maxUploadMb: number;
  diskWarnPct: number;
  autoNextOnError: boolean;
  scanDirs: string[];
}

export const DEFAULT_SETTINGS: RuntimeSettings = {
  lanOnlyAdmin: true,
  maxConcurrentStreams: 4,
  maxUploadMb: 2048,
  diskWarnPct: 10,
  autoNextOnError: true,
  scanDirs: [],
};

export function getSettings(db: Db): RuntimeSettings {
  return {
    lanOnlyAdmin: getSetting(db, 'lan_only_admin') !== 'false',
    maxConcurrentStreams: numSetting(db, 'max_concurrent_streams', DEFAULT_SETTINGS.maxConcurrentStreams),
    maxUploadMb: numSetting(db, 'max_upload_mb', DEFAULT_SETTINGS.maxUploadMb),
    diskWarnPct: numSetting(db, 'disk_warn_pct', DEFAULT_SETTINGS.diskWarnPct),
    autoNextOnError: getSetting(db, 'auto_next_on_error') !== 'false',
    scanDirs: getSettingJson<string[]>(db, 'scan_dirs', DEFAULT_SETTINGS.scanDirs),
  };
}

function numSetting(db: Db, key: string, fallback: number): number {
  const raw = getSetting(db, key);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function setSettings(db: Db, patch: Partial<RuntimeSettings>): RuntimeSettings {
  if (patch.lanOnlyAdmin !== undefined) setSetting(db, 'lan_only_admin', String(patch.lanOnlyAdmin));
  if (patch.maxConcurrentStreams !== undefined) setSetting(db, 'max_concurrent_streams', String(patch.maxConcurrentStreams));
  if (patch.maxUploadMb !== undefined) setSetting(db, 'max_upload_mb', String(patch.maxUploadMb));
  if (patch.diskWarnPct !== undefined) setSetting(db, 'disk_warn_pct', String(patch.diskWarnPct));
  if (patch.autoNextOnError !== undefined) setSetting(db, 'auto_next_on_error', String(patch.autoNextOnError));
  if (patch.scanDirs !== undefined) setSetting(db, 'scan_dirs', JSON.stringify(patch.scanDirs));
  return getSettings(db);
}

/** 首次启动：用 config.json / 内置默认值播种（已有值不覆盖） */
export function seedSettings(db: Db, configFile: ConfigFile): void {
  if (getSetting(db, 'lan_only_admin') === null && configFile.lanOnlyAdmin !== undefined) {
    setSetting(db, 'lan_only_admin', String(configFile.lanOnlyAdmin));
  }
  if (getSetting(db, 'max_concurrent_streams') === null && configFile.maxConcurrentStreams !== undefined) {
    setSetting(db, 'max_concurrent_streams', String(configFile.maxConcurrentStreams));
  }
  if (getSetting(db, 'max_upload_mb') === null && configFile.maxUploadMb !== undefined) {
    setSetting(db, 'max_upload_mb', String(configFile.maxUploadMb));
  }
  if (getSetting(db, 'disk_warn_pct') === null && configFile.diskWarnPct !== undefined) {
    setSetting(db, 'disk_warn_pct', String(configFile.diskWarnPct));
  }
  if (getSetting(db, 'scan_dirs') === null && configFile.scanDirs !== undefined) {
    setSetting(db, 'scan_dirs', JSON.stringify(configFile.scanDirs));
  }
}

export function passwordHash(db: Db): string | null {
  return getSetting(db, 'password_hash');
}

export function setPassword(db: Db, hash: string): void {
  setSetting(db, 'password_hash', hash);
}