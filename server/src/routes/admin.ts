/** 管理路由组装（/api/admin 前缀与鉴权/CSRF/局域网钩子在 app.ts 注入） */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { adminAuthRoutes } from './admin-auth.js';
import { adminLibraryRoutes } from './admin-library.js';
import { adminUploadRoutes } from './admin-upload.js';
import { adminScanRoutes } from './admin-scan.js';
import { adminSuggestionRoutes } from './admin-suggestions.js';
import { adminPlaylistRoutes } from './admin-playlists.js';
import { adminSystemRoutes } from './admin-system.js';

export async function adminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  await adminAuthRoutes(app, ctx);
  await adminLibraryRoutes(app, ctx);
  await adminUploadRoutes(app, ctx);
  await adminScanRoutes(app, ctx);
  await adminSuggestionRoutes(app, ctx);
  await adminPlaylistRoutes(app, ctx);
  await adminSystemRoutes(app, ctx);
}