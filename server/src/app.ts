/**
 * Fastify 应用组装：同一进程同时服务 SPA 与 API（设计文档 §8）。
 * buildApp() 供 index.ts（生产）与测试（app.inject）共用。
 */
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import staticPlugin from '@fastify/static';
import type { Db } from './db.js';
import { openDb, markRunningJobsInterrupted, nowIso } from './db.js';
import { resolveConfig, ensureLayout, readConfigFile, type BootstrapConfig } from './config.js';
import { getLogger, type Logger } from './logger.js';
import { ApiError } from './errors.js';
import { getSettings, seedSettings } from './settings.js';
import { SessionStore, parseCookie, SESSION_COOKIE, CSRF_HEADER, CSRF_VALUE } from './auth/sessions.js';
import { Lockout } from './auth/lockout.js';
import { isPrivateIp } from './security/lan.js';
import { RateLimiter } from './security/ratelimit.js';
import { StreamGate } from './security/streams.js';
import { IngestService } from './lib/ingest.js';
import { SuggestService, type FetchLike } from './lib/suggest.js';
import type { ScanItem } from './types.js';
import { publicRoutes } from './routes/public.js';
import { adminRoutes } from './routes/admin.js';

export interface AppContext {
  db: Db;
  cfg: BootstrapConfig;
  logger: Logger;
  sessions: SessionStore;
  lockout: Lockout;
  streamGate: StreamGate;
  ratePublic: RateLimiter;
  rateAdmin: RateLimiter;
  ingest: IngestService;
  suggest: SuggestService;
  /** 扫描预览状态（scanId → items），重启即失效（预览需重新生成） */
  scanStates: Map<string, { items: ScanItem[]; jobId: number; createdAt: number }>;
}

export interface BuildAppOptions {
  /** MUSICBOX_HOME 覆盖 */
  home?: string;
  configOverrides?: Partial<BootstrapConfig>;
  /** 测试：跳过 SPA 静态托管 */
  skipWebDist?: boolean;
  /** 测试：注入 fetch（建议服务） */
  fetchImpl?: FetchLike;
  /** 是否播种设置（测试可关） */
  seed?: boolean;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const cfg = resolveConfig({ home: opts.home, ...opts.configOverrides });
  ensureLayout(cfg);

  const db = openDb(cfg.dbPath);
  if (opts.seed !== false) {
    seedSettings(db, readConfigFile(cfg.home));
  }

  const logger = getLogger();
  const sessions = new SessionStore();
  const lockout = new Lockout(db);
  const streamGate = new StreamGate(() => getSettings(db).maxConcurrentStreams);
  const ratePublic = new RateLimiter(300); // 前台兜底限速：300 次/分钟/IP
  const rateAdmin = new RateLimiter(600);
  const ingest = new IngestService(db, cfg);
  const suggest = new SuggestService(db, cfg, opts.fetchImpl);

  const ctx: AppContext = {
    db,
    cfg,
    logger,
    sessions,
    lockout,
    streamGate,
    ratePublic,
    rateAdmin,
    ingest,
    suggest,
    scanStates: new Map(),
  };

  const app = Fastify({
    logger: false, // 使用自有 pino 日志
    bodyLimit: 1024 * 1024, // JSON 请求体 1MB 上限（上传走 multipart 流式）
    requestTimeout: 0, // 大文件上传不设请求超时（局域网场景）
    genReqId: () => Math.random().toString(36).slice(2),
  });

  // ---------------- multipart（上传流式解析） ----------------
  await app.register(multipart, {
    limits: {
      // 绝对上限 4GB；实际按设置 maxUploadMb 在处理器内动态校验
      fileSize: 4 * 1024 * 1024 * 1024,
      files: 200,
      fieldSize: 1024 * 1024,
    },
  });

  // ---------------- SPA 静态托管 ----------------
  const webDist = cfg.webDistDir;
  const hasWebDist = !opts.skipWebDist && fs.existsSync(path.join(webDist, 'index.html'));

  // ---------------- 统一错误体 {error:{code,message}}（§8） ----------------
  // 注意：必须在路由 register 之前设置，否则对已注册的子上下文不生效（Fastify 行为）
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send(err.toJSON());
    }
    // fastify/multipart 的文件过大等错误
    const code = (err as { code?: string }).code;
    if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_PART_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'payload_too_large', message: '上传文件超过大小上限' } });
    }
    // fastify 框架级 4xx（请求体解析失败、路由方法不允许等）→ 透传状态码，不记为服务器错误
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      const message =
        statusCode === 400
          ? '请求格式无效'
          : statusCode === 401
            ? '需要登录'
            : statusCode === 403
              ? '禁止访问'
              : statusCode === 404
                ? '资源不存在'
                : statusCode === 405
                  ? '方法不允许'
                  : statusCode === 413
                    ? '请求体过大'
                    : statusCode === 415
                      ? '不支持的内容类型'
                      : statusCode === 429
                        ? '请求过于频繁'
                        : '请求无效';
      return reply.code(statusCode).send({ error: { code: code ?? `http_${statusCode}`, message } });
    }
    // 真正的未处理错误：用自有 pino 记录（fastify logger:false 时 req.log 为 no-op）
    logger.error({ err, method: req.method, url: req.url }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal_error', message: '服务器内部错误' } });
  });

  // ---------------- SPA 回退（客户端路由）+ 后台局域网保护 ----------------
  app.setNotFoundHandler((req, reply) => {
    const url = (req.raw.url ?? '').split('?')[0] ?? '';
    if (url.startsWith('/api/')) {
      return reply.code(404).send({ error: { code: 'not_found', message: '资源不存在' } });
    }
    // /admin 后台页面：仅局域网可访问，其余 404（不暴露后台存在）
    if (url === '/admin' || url.startsWith('/admin/')) {
      const lanOnly = getSettings(ctx.db).lanOnlyAdmin;
      if (lanOnly && !isPrivateIp(clientIp(req))) {
        return reply.code(404).send({ error: { code: 'not_found', message: '资源不存在' } });
      }
    }
    if (hasWebDist) {
      const indexFile = path.join(webDist, 'index.html');
      if (fs.existsSync(indexFile)) {
        return reply.type('text/html').send(fs.readFileSync(indexFile));
      }
    }
    return reply.code(404).send({ error: { code: 'not_found', message: '资源不存在' } });
  });

  if (hasWebDist) {
    await app.register(staticPlugin, {
      root: webDist,
      prefix: '/',
      index: ['index.html'],
      setHeaders: (res, path) => {
        if (path.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });
  }

  // ---------------- 路由 ----------------
  await app.register(async (instance) => {
    instance.addHook('preHandler', async (req, reply) => {
      if (!ctx.ratePublic.check(clientIp(req))) {
        throw new ApiError(429, 'rate_limited', '请求过于频繁，请稍后再试');
      }
    });
    await publicRoutes(instance, ctx);
  });

  await app.register(
    async (instance) => {
      // 1. 局域网限定（§9.1）：非内网来源一律 404，不暴露后台存在
      instance.addHook('preHandler', async (req, reply) => {
        const lanOnly = getSettings(ctx.db).lanOnlyAdmin;
        if (lanOnly && !isPrivateIp(clientIp(req))) {
          throw new ApiError(404, 'not_found', '资源不存在');
        }
      });
      // 2. 管理接口限速
      instance.addHook('preHandler', async (req) => {
        if (!ctx.rateAdmin.check(clientIp(req))) {
          throw new ApiError(429, 'rate_limited', '请求过于频繁，请稍后再试');
        }
      });
      // 3. 会话鉴权（登录/初始化/会话查询除外）
      const openPaths = new Set(['/api/admin/session', '/api/admin/login', '/api/admin/setup']);
      instance.addHook('preHandler', async (req) => {
        const url = (req.raw.url ?? '').split('?')[0] ?? '';
        if (openPaths.has(url)) return;
        const token = parseCookie(req.headers.cookie)[SESSION_COOKIE];
        if (!ctx.sessions.isValid(token)) {
          throw new ApiError(401, 'unauthorized', '需要登录');
        }
      });
      // 4. CSRF：管理写接口校验自定义请求头 + SameSite cookie 双重防护（§9.3）
      instance.addHook('preHandler', async (req) => {
        const method = req.method;
        if (method === 'GET' || method === 'HEAD') return;
        const url = (req.raw.url ?? '').split('?')[0] ?? '';
        if (openPaths.has(url) || url === '/api/admin/logout') return;
        if (req.headers[CSRF_HEADER] !== CSRF_VALUE) {
          throw new ApiError(403, 'csrf_failed', 'CSRF 校验失败（缺少管理请求头）');
        }
      });
      await adminRoutes(instance, ctx);
    },
    { prefix: '/api/admin' },
  );

  // 关闭时清理
  app.addHook('onClose', async () => {
    ctx.suggest.stop();
    ctx.ratePublic.dispose();
    ctx.rateAdmin.dispose();
    try {
      ctx.db.close();
    } catch {
      /* ignore */
    }
  });

  return { app, ctx };
}

export function clientIp(req: FastifyRequest): string {
  // 未启用 trustProxy：始终使用套接字地址，防伪造 X-Forwarded-For
  return req.ip ?? req.raw.socket?.remoteAddress ?? 'unknown';
}

/** 启动时清理：孤儿暂存 + running 任务标记 interrupted（§10） */
export function startupCleanup(ctx: AppContext): void {
  try {
    const tmpEntries = fs.readdirSync(ctx.cfg.tmpDir);
    for (const entry of tmpEntries) {
      fs.rmSync(path.join(ctx.cfg.tmpDir, entry), { recursive: true, force: true });
    }
  } catch {
    /* ignore */
  }
  const n = markRunningJobsInterrupted(ctx.db);
  if (n > 0) ctx.logger.info({ count: n }, 'marked interrupted import jobs');
}

export { nowIso };