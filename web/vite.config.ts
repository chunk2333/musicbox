import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发模式：vite dev server (5173) 将 /api 代理到本地后端 (8330)
// 生产模式：构建产物由后端静态托管（同进程），无跨域问题
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8330',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});