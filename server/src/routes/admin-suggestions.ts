/**
 * 元数据建议（设计文档 §6.2 第二层 + 确认机制）：
 * 在线匹配结果必须经管理员确认才写入，不做全自动写入（反目标）。
 */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { badRequest, notFound } from '../errors.js';

export async function adminSuggestionRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // 建议列表（默认待处理）
  app.get('/suggestions', async (req) => {
    const statusRaw = String((req.query as Record<string, unknown>).status ?? 'pending');
    const status = statusRaw === 'all' ? undefined : (statusRaw as 'pending' | 'accepted' | 'dismissed');
    return { items: ctx.suggest.list(status) };
  });

  // 服务状态（MusicBrainz / CAA 可达性，§10：不可达时后台显示状态）
  app.get('/suggestions/status', async () => {
    return ctx.suggest.status();
  });

  // 生成建议（后台队列，限速 1 请求/秒）
  app.post<{ Body: { trackIds?: number[] } }>('/suggestions/generate', async (req) => {
    const trackIds = Array.isArray(req.body?.trackIds)
      ? (req.body!.trackIds as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : undefined;
    const queued = ctx.suggest.enqueue(trackIds);
    return { ok: true, queued };
  });

  // 采纳
  app.post<{ Params: { id: string } }>('/suggestions/:id/accept', async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('建议不存在');
    const result = await ctx.suggest.accept(id);
    if (!result.ok) throw badRequest(result.message, 'accept_failed');
    return result;
  });

  // 忽略
  app.post<{ Params: { id: string } }>('/suggestions/:id/dismiss', async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound('建议不存在');
    const ok = ctx.suggest.dismiss(id);
    if (!ok) throw badRequest('建议不存在或已处理', 'dismiss_failed');
    return { ok: true };
  });
}