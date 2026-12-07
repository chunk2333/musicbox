# MusicBox 🎵

> **🤖 开发声明**
>
> 本项目由 **DeepSeek Harness** 驱动 **本地部署的 Qwen 模型**开发：
> `Qwen4-35B-A3B` · `UD-Q4_K_XL 量化` · `qwen4-35b-a3b-ud-q4_k_xl` · `512K 上下文`
>
> 需求分析、架构设计、代码实现、测试编写、浏览器实测、部署发布——全流程由 AI 完成。

---

**自托管的私人音乐平台**：把你的 MP3 / FLAC 曲库放进局域网服务器，获得接近商业流媒体的浏览与播放体验——前台免登录即开即听，后台管理曲库、上传、扫描导入与共享歌单。**零原生依赖**（SQLite 使用 Node.js 内置 `node:sqlite`），无需编译器，一条 systemd 单元即可运行。

| 首页 | 专辑详情 | 全屏播放（同步歌词） |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![专辑详情](docs/screenshots/album-detail.png) | ![全屏播放](docs/screenshots/full-player.png) |

| 管理后台仪表盘 | 移动端 |
| --- | --- |
| ![后台](docs/screenshots/admin-dashboard.png) | ![移动端](docs/screenshots/mobile.png) |

---

## 功能介绍

### 前台（免登录）
- **浏览**：首页（最近播放 / 共享歌单 / 最近添加）、专辑、歌手、全部歌曲（列排序）、即时搜索（歌名/歌手/专辑，300ms 防抖）
- **播放**：Spotify 式播放底栏（播放/暂停/上下首/进度拖拽/音量/随机/列表循环/单曲循环）、播放队列抽屉（点选/插队/上移/移除/清空）、全屏播放页
- **歌词**：内嵌歌词与手动上传歌词；LRC 时间轴自动滚动同步、点击行跳转；纯文本歌词静态显示
- **个人歌单**：仅存于本设备浏览器（localStorage），支持新建/重命名/排序/移除、**导出/导入 JSON 备份**；界面明确提示"保存在本设备浏览器中"
- **共享歌单**：服务器端歌单，所有访客可见；可一键"复制为我的歌单"
- **主题与终端**：深色默认 + 浅色切换；响应式移动端（底部导航 + 紧凑播放栏）；**PWA**（可安装、离线应用壳）
- **播放状态可见**：元数据不完整的曲目显示"待完善"；磁盘文件缺失的曲目禁用并提示

### 后台（仅局域网可访问）
- **仪表盘**：曲库统计、磁盘占用与预警、待完善/文件缺失提醒、最近导入记录、系统健康、一键一致性检查
- **上传**：拖拽/多文件/专辑 zip；逐文件进度；结果分类（已入库 / 曲库已存在 / 拒收原因 / 失败）；扩展名 + 魔数双重校验
- **扫描导入**：配置服务器目录 → 预览（新增/重复/不支持/失败）→ 勾选确认入库；**复制语义**，原目录文件保持不动
- **曲库管理**：歌曲/专辑/歌手浏览与字段编辑、单曲改归属歌手/专辑、封面上传更换、歌词上传粘贴、删除（二次确认，连磁盘文件）；"待完善"过滤视图
- **元数据建议**：对接 MusicBrainz / Cover Art Archive 生成歌名/歌手/专辑/封面建议，**必须人工采纳才写入**；限速遵守官方政策、离线静默降级
- **共享歌单管理**：创建/编辑/排序/删除歌单及曲目、封面上传
- **系统设置**：管理员密码修改、局域网限定开关、并发流/上传大小/磁盘预警阈值、错误自动跳曲

### 数据与入库规则
- 仅支持 **MP3 / FLAC**；无转码，原样流式播放（HTTP Range 断点/拖动）
- 标签缺失时歌名由文件名兜底；歌手/专辑按"规范化精确匹配"归并（NFKC + 去标点），**不做模糊匹配、不提供合并工具**
- 无歌手曲目归入"未知歌手"展示（不创建实体）；无专辑归入"单曲"
- 内容哈希（SHA-256）去重：重复上传/扫描自动识别
- 数据库为唯一真相源：目录结构丢失不影响元数据

### 安全设计
- 密码 scrypt 加盐哈希；登录连续失败 5 次锁定 15 分钟
- 会话：HttpOnly + SameSite=Strict Cookie，7 天滑动续期
- CSRF：管理写操作强制自定义请求头（login/setup/logout 豁免）
- **后台局域网限定**：非内网来源访问 `/admin` 与 `/api/admin/*` 一律 404（不暴露后台存在）
- 限速：前台 300 次/分/IP、后台 600 次/分/IP；并发音频流默认 4/IP（超出 429）
- 上传：zip-slip 防护、大小上限、磁盘空间预检
- 审计日志：导入/删除/设置变更等关键操作留痕

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Node.js ≥ 22.5（内置 `node:sqlite`，**零原生依赖**）、Fastify 5、music-metadata、yauzl、pino（按天滚动日志） |
| 前端 | React 18、Vite 6、TypeScript、react-router 6、zustand（persist）、lucide-react、手写 CSS（深色/浅色主题变量）、PWA（manifest + Service Worker） |
| 测试 | Vitest：后端 134 项（单元 + `app.inject` 集成）、前端 64 项（jsdom 组件/状态/工具）；Playwright E2E 两轮全按钮覆盖 |

---

## 本地开发

```bash
# 环境：Node.js >= 22.5
npm run setup            # 安装 server/ 与 web/ 依赖

npm run dev:server       # 后端（tsx watch，默认数据目录 ~/.musicbox-dev 或 MUSICBOX_HOME）
npm run dev:web          # 前端 Vite dev server（代理 /api → 127.0.0.1:8330）

npm run build            # 构建前端 + 后端
npm run test             # 全部测试（server 134 + web 64）
npm run typecheck        # 双端类型检查
```

E2E（可选，需 Playwright 浏览器）：

```bash
cd .e2e && npm i && npx playwright install chromium
node e2e-local.mjs http://127.0.0.1:8330    # 前台+后台全按钮 15 步
node e2e-pass2.mjs  http://127.0.0.1:8330    # 封面上传/导出导入/滑块/队列等深度控件
node deploy-smoke.mjs http://<host>:8330     # 部署后冒烟（自动清理测试数据）
```

---

## 部署教程

### 0. 服务器要求

- Linux + systemd；Node.js ≥ 22.5（`node --version` 确认；**不需要** gcc/make）
- 磁盘：曲库大小 × 1（复制语义）+ 若干封面/歌词
- 端口：**8330**（程序内置禁止 80/443/3000/5432/6379/22；如需换端口改 `config.json`）
- 仅局域网使用；**不要**把端口直接暴露公网（远程访问请用 WireGuard/Tailscale 等隧道，无内置 TLS）

### 1. 创建运行用户与目录

```bash
useradd --system --home /srv/musicbox --shell /usr/sbin/nologin musicbox
mkdir -p /srv/musicbox/app /srv/musicbox/app/public /srv/musicbox/data /srv/musicbox/logs
```

最终布局：

```
/srv/musicbox
├── config.json        # 引导配置（端口/宿主），权限 600
├── app/
│   ├── dist/          # 后端编译产物
│   ├── node_modules/  # 生产依赖
│   └── public/        # 前端构建产物（后端静态托管）
├── data/              # musicbox.db + library/ + covers/ + lyrics/ + tmp/
└── logs/              # 按天滚动日志（保留 14 天）
```

### 2. 构建并上传产物

```bash
# 开发机
npm run build
tar czf mb-app.tgz -C server dist package.json package-lock.json node_modules
tar czf mb-web.tgz -C web dist
scp mb-app.tgz mb-web.tgz root@<host>:/tmp/

# 服务器
tar xzf /tmp/mb-app.tgz -C /srv/musicbox/app
rm -rf /srv/musicbox/app/public && mkdir -p /srv/musicbox/app/public
tar xzf /tmp/mb-web.tgz --strip-components=1 -C /srv/musicbox/app/public
printf '{ "port": 8330, "host": "0.0.0.0" }\n' > /srv/musicbox/config.json
chmod 600 /srv/musicbox/config.json
chown -R musicbox:musicbox /srv/musicbox
find /srv/musicbox -name '._*' -delete   # 清理 macOS tar 的元数据文件（如有）
```

> 服务器上没有 node_modules 时也可：`cd /srv/musicbox/app && npm ci --omit=dev`。

### 3. systemd 服务

创建 `/etc/systemd/system/musicbox.service`：

```ini
[Unit]
Description=MusicBox Private Music Platform
After=network.target

[Service]
Type=simple
User=musicbox
Group=musicbox
Environment=MUSICBOX_HOME=/srv/musicbox
WorkingDirectory=/srv/musicbox/app
ExecStart=/usr/bin/node /srv/musicbox/app/dist/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now musicbox
curl -s http://127.0.0.1:8330/api/health   # {"ok":true,...}
```

### 4. 首次使用

1. 局域网打开 `http://<host>:8330` —— 前台免登录即可浏览（空曲库时显示引导）。
2. 进入 `/admin`（侧边栏盾牌图标）→ 首次进入为**设置管理员密码**页（≥ 8 位）。
3. 上传音乐（后台"上传"页拖拽），或配置"扫描导入"目录后预览确认入库。

忘记管理员密码（服务器本地重置，无需旧密码）：

```bash
sudo -u musicbox node /srv/musicbox/app/dist/cli.js password 新密码
sudo -u musicbox node /srv/musicbox/app/dist/cli.js status
```

### 5. 备份与恢复

```bash
# 完整备份 = 数据目录（数据库 + 曲库 + 封面 + 歌词）
tar czf musicbox-backup-$(date +%F).tar.gz -C /srv/musicbox data
# 恢复：停服务 → 解包覆盖 data/ → 起服务
```

个人歌单/播放记录在各浏览器本地，后台"共享歌单"页与歌单详情页提供 JSON 导出。

### 6. 更新

重复第 2 步覆盖 `app/dist` 与 `app/public`（数据不动），然后 `systemctl restart musicbox`。

---

## 配置说明

**引导配置** `/srv/musicbox/config.json`（仅首次播种与端口/宿主）：

```json
{ "port": 8330, "host": "0.0.0.0", "scanDirs": [], "maxConcurrentStreams": 4,
  "maxUploadMb": 2048, "diskWarnPct": 10, "lanOnlyAdmin": true }
```

**运行期设置**以数据库 settings 表为唯一真相源，后台"系统设置"页可改：局域网限定、并发流上限、上传大小上限、磁盘预警阈值、错误自动跳曲。

---

## 仓库结构

```
├── server/            # 后端（Fastify + node:sqlite）
│   ├── src/           #   app/config/db/auth/security/lib/routes
│   └── test/          #   134 项测试 + 音频 fixture
├── web/               # 前端（React + Vite）
│   ├── src/           #   页面/组件/状态/音频引擎/样式
│   └── test/          #   64 项测试
├── .e2e/              # Playwright E2E（本地全量/深度控件/部署冒烟）
├── deploy/            # 运维指南（systemd/备份/故障处理）
├── docs/              # 设计文档与截图
└── scripts/           # fixture 生成等脚本
```

更多运维细节（日志、故障处理、安全边界表）见 [deploy/README.md](deploy/README.md)；**新会话/新成员交接**见 [docs/HANDOFF.md](docs/HANDOFF.md)；完整产品设计见 [docs/superpowers/specs/](docs/superpowers/specs/)。

---

## 许可

本项目为个人/私人用途实现，默认保留所有权利（未附 LICENSE 文件）；如需开源请自行添加许可证。