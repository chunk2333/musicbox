/**
 * 结构化日志（pino）。生产环境按天滚动、保留 14 天（§11）。
 * 导入/删除等关键操作通过 logAudit 留审计记录。
 */
import pino from 'pino';

let current: pino.Logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function getLogger(): pino.Logger {
  return current;
}

export function setLogger(logger: pino.Logger): void {
  current = logger;
}

/** 生产入口调用：切换为按天滚动的文件日志（保留 14 天） */
export function initFileLogger(file: string): void {
  current = pino({
    level: process.env.LOG_LEVEL ?? 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    transport: {
      target: 'pino-roll',
      options: {
        file,
        frequency: 'daily',
        limit: { count: 14 },
        mkdir: true,
        dateFormat: 'yyyy-LL-dd',
      },
    },
  });
}

/** 关键操作审计日志 */
export function logAudit(
  logger: pino.Logger,
  action: string,
  detail: Record<string, unknown> = {},
): void {
  logger.info({ audit: true, action, ...detail }, `audit:${action}`);
}

export type Logger = pino.Logger;