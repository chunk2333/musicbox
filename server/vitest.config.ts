import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: 'forks',
    // 测试使用独立的临时数据目录，禁止误碰真实数据
    env: {
      NODE_NO_WARNINGS: '1',
      LOG_LEVEL: 'silent',
    },
  },
});