/**
 * MusicBox 服务入口：单个 Node.js 进程（后端 + 静态托管 SPA），
 * systemd 服务 musicbox.service（设计文档 §12）。
 */
import { buildApp, startupCleanup } from './app.js';
import { resolveConfig, ensureLayout } from './config.js';
import { initFileLogger, getLogger, logAudit } from './logger.js';
import { runConsistencyCheck } from './lib/consistency.js';

async function main(): Promise<void> {
  const cfg = resolveConfig();
  ensureLayout(cfg);

  if (process.env.NODE_ENV !== 'test') {
    initFileLogger(`${cfg.logsDir}/musicbox.log`);
  }
  const logger = getLogger();

  const { app, ctx } = await buildApp({ configOverrides: { home: cfg.home, webDistDir: cfg.webDistDir } });

  // 启动清理：孤儿暂存 + interrupted 任务（§10）
  startupCleanup(ctx);

  await app.listen({ port: cfg.port, host: cfg.host });
  logger.info(
    { port: cfg.port, host: cfg.host, home: cfg.home, version: (await import('./lib/stats.js')).APP_VERSION },
    'MusicBox 已启动',
  );
  logAudit(logger, 'server.start', { port: cfg.port });

  // 启动时一致性检查（异步，不阻塞启动；§10）
  runConsistencyCheck(ctx.db, ctx.cfg)
    .then((report) => {
      if (report.missing > 0 || report.restored > 0) {
        logger.info({ report }, 'startup consistency check completed');
      }
    })
    .catch((err) => logger.error({ err }, 'startup consistency check failed'));

  // 优雅退出
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, '收到退出信号，正在关闭...');
    logAudit(logger, 'server.stop', { signal });
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, '关闭出错');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  // 启动失败（如端口被占、数据库损坏）
  console.error('MusicBox 启动失败:', err);
  process.exit(1);
});