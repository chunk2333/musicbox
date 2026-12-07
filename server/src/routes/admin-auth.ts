/**
 * 管理员认证（设计文档 §9.2/§9.3）：
 * 单一密码 + scrypt 哈希 + 会话 cookie（HttpOnly、SameSite=Strict）+ 失败锁定。
 * 首次启动引导设置密码；忘记密码走服务器本地 CLI（dist/cli.js）。
 */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { badRequest, conflict, locked, unauthorized } from '../errors.js';
import { hashPassword, verifyPassword, passwordIssue } from '../auth/password.js';
import { serializeSessionCookie, parseCookie, SESSION_COOKIE, SESSION_TTL_MS } from '../auth/sessions.js';
import { getSettings, passwordHash, setPassword } from '../settings.js';
import { logAudit } from '../logger.js';

interface Body {
  password?: string;
  currentPassword?: string;
  newPassword?: string;
}

export async function adminAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { db } = ctx;

  // 会话状态（无需鉴权：前端据此决定显示登录页还是初始化页）
  app.get('/session', async (req) => {
    const token = parseCookie(req.headers.cookie)[SESSION_COOKIE];
    return {
      authenticated: ctx.sessions.isValid(token),
      needsSetup: passwordHash(db) === null,
      lanOnlyAdmin: getSettings(db).lanOnlyAdmin,
      version: (await import('../lib/stats.js')).APP_VERSION,
    };
  });

  // 首次启动引导设置
  app.post<{ Body: Body }>('/setup', async (req, reply) => {
    if (passwordHash(db) !== null) {
      throw conflict('管理员密码已设置，请直接登录', 'already_setup');
    }
    const password = req.body?.password;
    const issue = passwordIssue(password ?? '');
    if (issue) throw badRequest(issue, 'invalid_password');
    setPassword(db, hashPassword(password!));
    const token = ctx.sessions.create();
    reply.header('Set-Cookie', serializeSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)));
    logAudit(ctx.logger, 'admin.setup');
    return { ok: true };
  });

  // 登录
  app.post<{ Body: Body }>('/login', async (req, reply) => {
    const stored = passwordHash(db);
    if (stored === null) {
      throw badRequest('尚未设置管理员密码，请先完成初始化', 'not_setup');
    }
    const lockedMs = ctx.lockout.lockedForMs();
    if (lockedMs > 0) {
      throw locked(
        `登录失败次数过多，账户已锁定，请 ${Math.ceil(lockedMs / 60000)} 分钟后再试`,
        'locked',
      );
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length === 0) {
      throw badRequest('请输入密码', 'invalid_password');
    }
    if (!verifyPassword(password, stored)) {
      const res = ctx.lockout.registerFailure();
      logAudit(ctx.logger, 'admin.login_failed', { locked: res.locked });
      if (res.locked) {
        throw locked(`连续登录失败，账户已锁定 ${Math.ceil(res.lockedForMs / 60000)} 分钟`, 'locked');
      }
      throw unauthorized('密码错误', 'bad_credentials');
    }
    ctx.lockout.reset();
    const token = ctx.sessions.create();
    reply.header('Set-Cookie', serializeSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)));
    logAudit(ctx.logger, 'admin.login');
    return { ok: true };
  });

  // 登出
  app.post('/logout', async (req, reply) => {
    const token = parseCookie(req.headers.cookie)[SESSION_COOKIE];
    ctx.sessions.destroy(token);
    reply.header('Set-Cookie', serializeSessionCookie(null, 0));
    return { ok: true };
  });

  // 修改密码（需当前密码；改后其他会话全部失效）
  app.post<{ Body: Body }>('/password', async (req, reply) => {
    const stored = passwordHash(db);
    const current = req.body?.currentPassword ?? '';
    if (!verifyPassword(current, stored)) {
      throw unauthorized('当前密码错误', 'bad_credentials');
    }
    const next = req.body?.newPassword ?? '';
    const issue = passwordIssue(next);
    if (issue) throw badRequest(issue, 'invalid_password');
    setPassword(db, hashPassword(next));
    const token = parseCookie(req.headers.cookie)[SESSION_COOKIE];
    ctx.sessions.destroyAllExcept(token ?? '');
    logAudit(ctx.logger, 'admin.password_changed');
    return { ok: true };
  });
}