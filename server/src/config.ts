/**
 * 配置解析。
 *
 * 引导配置来自 <MUSICBOX_HOME>/config.json（端口、宿主、初始默认值），
 * 运行期可变设置（密码、扫描目录、限额等）以数据库 settings 表为唯一真相源，
 * 首次启动时用 config.json / 内置默认值播种。见设计文档 §7.1/§7.2/§13。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface BootstrapConfig {
  /** 监听端口（必须避开 80/443/3000/5432/6379/22） */
  port: number;
  /** 监听地址 */
  host: string;
  /** 部署根目录（/srv/musicbox） */
  home: string;
  dataDir: string;
  libraryDir: string;
  coversDir: string;
  lyricsDir: string;
  tmpDir: string;
  logsDir: string;
  dbPath: string;
  /** 前端构建产物目录（由后端静态托管） */
  webDistDir: string;
}

export interface ConfigFile {
  port?: number;
  host?: string;
  /** 首次启动播种 settings 表 */
  scanDirs?: string[];
  maxConcurrentStreams?: number;
  maxUploadMb?: number;
  diskWarnPct?: number;
  lanOnlyAdmin?: boolean;
}

export const DEFAULT_PORT = 8330;
export const DEFAULT_HOST = '0.0.0.0';

/** 设计文档 §3：机器上已被占用的端口，禁止使用 */
export const FORBIDDEN_PORTS = new Set([80, 443, 3000, 5432, 6379, 22]);

export function resolveConfig(overrides: Partial<BootstrapConfig> = {}): BootstrapConfig {
  const home = overrides.home ?? process.env.MUSICBOX_HOME ?? '/srv/musicbox';
  const dataDir = path.join(home, 'data');
  const cfg: BootstrapConfig = {
    port: overrides.port ?? DEFAULT_PORT,
    host: overrides.host ?? DEFAULT_HOST,
    home,
    dataDir,
    libraryDir: path.join(dataDir, 'library'),
    coversDir: path.join(dataDir, 'covers'),
    lyricsDir: path.join(dataDir, 'lyrics'),
    tmpDir: path.join(dataDir, 'tmp'),
    logsDir: path.join(home, 'logs'),
    dbPath: path.join(dataDir, 'musicbox.db'),
    webDistDir: overrides.webDistDir ?? path.join(home, 'app', 'public'),
  };

  // config.json 覆盖端口/宿主（显式 overrides 优先）
  const configFile = path.join(home, 'config.json');
  if (!overrides.port && !overrides.host && fs.existsSync(configFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8')) as ConfigFile;
      if (typeof parsed.port === 'number') cfg.port = parsed.port;
      if (typeof parsed.host === 'string') cfg.host = parsed.host;
    } catch {
      // 配置文件损坏时静默使用默认值，由日志/启动信息提示
    }
  }

  if (FORBIDDEN_PORTS.has(cfg.port)) {
    throw new Error(
      `端口 ${cfg.port} 被设计文档禁止使用（80/443/3000/5432/6379/22），请更换端口`,
    );
  }
  return cfg;
}

export function readConfigFile(home: string): ConfigFile {
  const configFile = path.join(home, 'config.json');
  if (!fs.existsSync(configFile)) return {};
  try {
    return JSON.parse(fs.readFileSync(configFile, 'utf8')) as ConfigFile;
  } catch {
    return {};
  }
}

/** 确保目录布局存在（§7.2） */
export function ensureLayout(cfg: BootstrapConfig): void {
  for (const dir of [cfg.dataDir, cfg.libraryDir, cfg.coversDir, cfg.lyricsDir, cfg.tmpDir, cfg.logsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}