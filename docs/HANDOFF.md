# MusicBox 项目交接文档（HANDOFF）

> 供新会话/新成员快速理解项目全貌。最后更新：2026-12-07（v1.0.0 发布后）。
> 面向用户的 README 见仓库根目录；运维细节见 `deploy/README.md`；原始设计见 `docs/superpowers/specs/2026-12-07-private-music-platform-design.md`。

## 1. 项目是什么

自托管**私人音乐平台**：局域网服务器托管 MP3/FLAC 曲库，前台免登录浏览/播放（Spotify 式 UI、同步歌词、本地歌单、共享歌单），后台（仅局域网）管理上传/扫描/元数据/歌单/设置。
**开发方式**：DeepSeek Harness 驱动本地部署的 Qwen4-35B-A3B UD-Q4_K_XL（512K 上下文）全流程开发（README 开头有声明）。

- 仓库：https://github.com/chunk2333/musicbox（公开）；Release：`v1.0.0`
- 已部署实例：http://192.168.123.172:8330（Debian 13，systemd `musicbox` 服务，端口 8330；**禁用 80/443/3000/5432/6379/22**）
- 管理员密码：部署时经 UI 初始化设置（不入库不入文档）；忘记时用 `node dist/cli.js password <新密码>` 本地重置

## 2. 技术栈与零依赖约束

- 后端：Node.js ≥22.5、Fastify 5、**`node:sqlite`（内置模块，刻意不用 better-sqlite3——服务器无 gcc/make，零原生依赖是硬约束）**、music-metadata、yauzl、pino + pino-roll（`limit: { count: 14 }`）
- 前端：React 18、Vite 6、TS、react-router 6、zustand(persist)、lucide-react、手写 CSS（CSS 变量深色/浅色）、PWA（manifest + sw.js：导航网络优先、资源缓存优先、/api 永不缓存）
- 测试：Vitest（server 134 / web 64）；E2E：Playwright（`.e2e/` 三个脚本）

## 3. 代码地图

```
server/src/
  index.ts cli.ts app.ts config.ts db.ts errors.ts types.ts settings.ts logger.ts
  lib/     normalize filenames hash metadata ingest zip scan consistency stats suggest
  security/ lan ratelimit streams
  auth/    password sessions lockout
  routes/  public admin admin-auth admin-library admin-upload admin-scan admin-suggestions admin-playlists admin-system mappers
server/test/        134 项 + fixtures/（make-fixtures.sh 可再生成）
web/src/
  App.tsx main.tsx api.ts types.ts
  state/   player.ts local.ts(歌单/最近/偏好, localStorage) toast.ts
  audio/   engine.ts（单例 audio + loadedmetadata 重试播放）
  lib/     format.ts lrc.ts
  components/ layout/ Sidebar TopBar BottomNav AppLayout · player/ PlayerBar Slider QueueDrawer FullPlayerPage · library/ TrackList CoverCard · common/ CoverImage Modal ToastHost EmptyState AddToPlaylistModal
  pages/   Home Albums AlbumDetail Artists ArtistDetail Tracks Search Playlists PlaylistDetail
  admin/   AdminApp Dashboard Upload Scan Library LibraryAlbumsArtists SuggestionsPanel PlaylistsAdmin Settings
  styles/  global.css layout.css admin.css
.e2e/      e2e-local.mjs(15 步全按钮) e2e-pass2.mjs(深度控件) mobile-controls.mjs(移动端/桌面控件回归) deploy-smoke.mjs(部署冒烟, 自动清理)
deploy/    README.md（systemd/备份/故障）   scripts/ docs/
```

## 4. 关键设计决策（偏离直觉处，改动前必读）

1. **规范化精确匹配**：歌手/专辑归并 = NFKC + 小写 + **删除全部标点符号** + 压缩空白（`AC/DC`→`acdc`）；**不做模糊匹配、不提供合并工具**（用户确认）。
2. **无歌手曲目不建"未知歌手"实体**（artist_id NULL，仅展示兜底）；无专辑 → album_id NULL、目录 `Single`。
3. **数据库是唯一真相源**：目录结构丢失不影响元数据；编辑元数据不动磁盘文件。
4. **复制语义**：上传/扫描入库为复制，原目录只读不动；磁盘预检（上传 2×、扫描 1× 大小）。
5. **歌词**：仅内嵌（music-metadata 不映射 USLT → 自写 `extractNativeLyrics` 扫 ID3 TXXX:USLT/USLT、FLAC Vorbis `lyrics`）或后台手动上传；无自动下载歌词。
6. **元数据建议**：MusicBrainz/CAA 仅生成建议，**人工采纳才写库**；1.1s/0.6s 节流、UA 头、离线静默降级。
7. **个人歌单仅 localStorage**（UI 必须提示"保存在本设备浏览器中"）；共享歌单在服务器端。
8. **后台局域网限定**：非内网访问 /admin 与 /api/admin/* 一律 404（不暴露存在）。
9. 错误体统一 `{error:{code,message}}`；管理写操作需头 `x-musicbox-csrf: 1`（login/setup/logout 豁免）。
10. 前端 API 客户端：无 body 的 POST **不得**带 `content-type: application/json`（否则 fastify 解析空体报 400）。

## 5. 踩过的坑（新会话勿重犯）

| 坑 | 结论 |
| --- | --- |
| pino-roll 选项 | 是 `limit: { count: N }`，不是 `{ files: N }`（后者启动即崩） |
| `Fastify({ logger: false })` | `req.log` 是 no-op！错误日志必须用自有 pino（`logger.error`），否则 500 无日志 |
| fastify 框架级 4xx | 错误处理器要把 `statusCode 4xx` 透传，不能一律 500 |
| `node:stream` 的 pipeline | 是回调版；流式上传要用 `node:stream/promises`，且出错要 destroy 源流否则 multipart 挂起 |
| yauzl | 非法 zip 条目（zip-slip）发 'error' 事件并自动关闭，需 settled 守卫；lazyEntries 要先调一次 `readEntry()` |
| music-metadata | 不映射 USLT 歌词；FLAC 封面 mimeType 不可靠 → 按魔数嗅探 |
| Range 416 | 发送 JSON 前必须重置 `Content-Type: application/json` |
| 音频引擎 | 换曲时 play()/load() 并发会 AbortError；正确模式 = 换曲只 load()，`loadedmetadata`/`canplay` 后按意图重试 play() |
| CSS 层叠 | 静态元素 z-index 无效需 position；绝对定位徽章会遮按钮中心 → `pointer-events: none`；`.cover-fill` 规则须置于 `.cover-placeholder` 前（保 flex 居中） |
| CoverImage | img 无尺寸类会在固定容器里按原始尺寸裁左上角 → 统一 `.cover-fill`（100% + object-fit: cover） |
| Playwright | `getByRole(name)` 默认子串匹配（"下一首"命中行内按钮 aria-label）→ 控件选择器限定容器 + exact |
| macOS tar | 带 `._*` AppleDouble，服务器解压后 `find -name '._*' -delete` |

## 6. 测试与 E2E 命令

```bash
cd server && npx vitest run        # 134
cd web && npx vitest run           # 64
cd web && npx tsc --noEmit && cd ../server && npx tsc --noEmit
# E2E（需 PLAYWRIGHT_BROWSERS_PATH 指向 .pw-browsers）
cd .e2e && node e2e-local.mjs http://127.0.0.1:8330    # 前台+后台全按钮 15 步
cd .e2e && node e2e-pass2.mjs  http://127.0.0.1:8330    # 封面 filechooser/导出导入/滑块/队列/改密码…
cd .e2e && node deploy-smoke.mjs http://<host>:8330     # 部署冒烟（自动清理）
cd .e2e && PLAYWRIGHT_BROWSERS_PATH=../.pw-browsers node mobile-controls.mjs [baseUrl]  # 390px 视口控件溢出/成组检查
```

E2E 约定：截图落 `.e2e-shots/`（gitignore）；监控 console.error / pageerror / HTTP≥500 / 死按钮；问题清单写 `problems.txt`。

## 7. 部署与运维速查

- 服务：`systemctl status|restart musicbox`；日志 `journalctl -u musicbox` + `/srv/musicbox/logs/`
- 目录：`/srv/musicbox/{config.json, app/{dist,node_modules,public}, data/{musicbox.db,library,covers,lyrics,tmp}, logs}`
- 更新：本地 `npm run build` → tar 上传 → 覆盖 `app/dist` 与 `app/public` → `chown -R musicbox` → restart
- 备份：`tar czf backup.tgz -C /srv/musicbox data`
- 本地开发服务器：`MUSICBOX_HOME=<dir> node server/dist/index.js`（注意 kill 旧进程用 `lsof -tiTCP:8330`，pkill -f 匹配不到 env 型进程）

## 8. 已知边界（设计内，非缺陷）

无 TLS（仅局域网/隧道使用）；无转码（仅 MP3/FLAC 原样流播）；无歌手合并/模糊匹配；建议功能依赖外网（离线静默）；个人歌单不跨设备；单用户管理员（无多账户）；PWA 离线仅应用壳（曲库数据永不缓存）。

## 9. 凭据与安全提醒

- 测试服务器 SSH：root@192.168.123.172（凭据见历史用户消息，**刻意不落盘不入文档**；本机已配 SSH key 可直连）
- GitHub token 曾在对话中明文出现 → 应视为已暴露，**需撤销轮换**；仓库推送用一次性 URL 带 token，remote 为干净 URL，凭据未入库
- 部署实例管理员密码仅在初始化 UI 设置；CLI 可重置

## 10. Git 历史摘要

```
ebb709b docs: README 开头增加开发声明
41a05a9 docs: 根 README + 界面截图
f9f1170 fix(web): 详情大封面左上角裁切（.cover-fill）
8bb8b35 fix(web): 队列徽章遮挡按钮 + 刷新历史常驻
d1ab67c feat: 完整实现（后端+前端+测试+部署）
fe80b0e / 9bdd122 docs: 设计文档与评审结论
```