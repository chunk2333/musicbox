# MusicBox 部署与运维指南

私有音乐平台（设计文档：`docs/superpowers/specs/2026-12-07-private-music-platform-design.md`）。
本目录记录部署结构、服务管理、备份与故障处理。

## 1. 运行环境要求

- Node.js >= 22.5（使用内置 `node:sqlite`，**零原生依赖**，无需编译器）
- Linux + systemd（推荐）；其他平台可用 pm2/nohup 等价托管
- 磁盘：曲库大小 × 1（复制语义，原文件不动）+ 封面/歌词若干

当前部署实例：**http://192.168.123.172:8330**（端口 8330；设计文档 §3 禁止占用 80/443/3000/5432/6379/22，服务器程序亦会拒绝这些端口）。

## 2. 服务器目录结构（`/srv/musicbox`）

```
/srv/musicbox
├── config.json          # 引导配置（端口/宿主/初始默认值），权限 600
├── app/
│   ├── dist/            # 后端编译产物（server/src → tsc）
│   ├── node_modules/    # 生产依赖（npm prune --omit=dev 后）
│   ├── package.json
│   └── public/          # 前端构建产物（web/dist，由后端静态托管）
├── data/
│   ├── musicbox.db      # SQLite（唯一真相源：元数据/歌单/设置/会话无关）
│   ├── library/         # 曲库（artist/album/NN - title.ext）
│   ├── covers/          # 封面文件
│   ├── lyrics/          # 歌词文件（手动上传）
│   └── tmp/             # 上传/zip 解压暂存（启动时清理）
└── logs/                # 按天滚动日志（保留 14 个文件）
```

运行账户：`musicbox`（system 用户，nologin）。所有文件属主为 `musicbox:musicbox`。

## 3. systemd 服务

单元文件：`/etc/systemd/system/musicbox.service`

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

常用命令：

```bash
systemctl status musicbox        # 状态
systemctl restart musicbox       # 重启（更新后）
journalctl -u musicbox -f        # 实时日志
tail -f /srv/musicbox/logs/musicbox.$(date +%F).*.log   # 文件日志
```

## 4. 部署 / 更新流程

```bash
# 本地（开发机）
cd server && npm run build            # 产出 server/dist
cd ../web  && npm run build           # 产出 web/dist

# 打包上传（排除 node_modules 时改为服务器端 npm ci --omit=dev）
tar czf mb-app.tgz -C server dist package.json package-lock.json node_modules
tar czf mb-web.tgz -C web dist
scp mb-app.tgz mb-web.tgz root@<host>:/tmp/

# 服务器
tar xzf /tmp/mb-app.tgz -C /srv/musicbox/app
rm -rf /srv/musicbox/app/public && mkdir -p /srv/musicbox/app/public
tar xzf /tmp/mb-web.tgz --strip-components=1 -C /srv/musicbox/app/public
chown -R musicbox:musicbox /srv/musicbox
systemctl restart musicbox
curl -s http://127.0.0.1:8330/api/health
```

> 注意：macOS 打的 tar 包含 `._*` AppleDouble 文件，解压后执行
> `find /srv/musicbox -name '._*' -delete` 清理。

## 5. 首次使用与管理员密码

1. 局域网内打开 `http://<host>:8330` → 前台无需登录即可浏览（空曲库时显示引导）。
2. 进入 `/admin`（侧边栏盾牌按钮）→ 首次进入为"设置管理员密码"页（≥8 位）。
3. 忘记管理员密码时，在服务器上本地重置（无需旧密码，体现"物理接触即信任"边界）：

```bash
sudo -u musicbox node /srv/musicbox/app/dist/cli.js password 新密码
# 查看状态
sudo -u musicbox node /srv/musicbox/app/dist/cli.js status
```

## 6. 备份与恢复

- **完整备份** = 打包 `/srv/musicbox/data`（数据库 + 曲库 + 封面 + 歌词）：

```bash
tar czf musicbox-backup-$(date +%F).tar.gz -C /srv/musicbox data
```

- 曲库目录结构丢失不影响元数据（数据库为唯一真相源，§6.3）；`library/` 重建需重新上传或扫描导入。
- 个人歌单/播放记录在各浏览器 localStorage 中，后台"共享歌单"页与歌单详情页提供 **导出 JSON** 备份。

## 7. 安全边界（设计文档 §9）

| 项 | 实现 |
| --- | --- |
| 后台局域网限定 | 非内网来源访问 `/admin`、`/api/admin/*` 一律 404（设置 `lanOnlyAdmin`，默认开） |
| 密码 | scrypt 加盐哈希；登录 5 次失败锁定 15 分钟 |
| 会话 | HttpOnly + SameSite=Strict cookie `mb_admin`，7 天滑动续期 |
| CSRF | 管理写操作需 `x-musicbox-csrf: 1` 头（login/setup/logout 豁免） |
| 限速 | 前台 300 次/分/IP；后台 600 次/分/IP；并发音频流默认 4/IP（超出 429） |
| 上传 | 扩展名+魔数双重校验（仅 MP3/FLAC/zip）、zip-slip 防护、大小上限默认 2048MB |
| 传输 | 无 TLS（局域网 HTTP）。**不要**将 8330 直接暴露公网；如需远程访问请用 WireGuard/Tailscale 等隧道 |

## 8. 测试

```bash
cd server && npx vitest run     # 134 项（单元 + app.inject 集成）
cd web    && npx vitest run     # 64 项（jsdom 组件/状态/工具）
cd web    && npx tsc --noEmit   # 前端类型检查
cd server && npx tsc --noEmit   # 后端类型检查
```

E2E（Playwright，需 `PLAYWRIGHT_BROWSERS_PATH` 指向已下载浏览器）：

```bash
cd .e2e && node e2e-local.mjs http://127.0.0.1:8330     # 本地全量 15 步
cd .e2e && node deploy-smoke.mjs http://<host>:8330     # 部署冒烟（自动清理测试数据）
```

## 9. 故障处理

- **服务起不来**：`journalctl -u musicbox -n 50`；常见原因为 `config.json` 端口被占用或属主错误。
- **上传失败 413**：后台"系统设置 → 单文件大小上限"调整。
- **曲目"文件缺失"**：磁盘文件被外部移动/删除；一致性检查（仪表盘按钮）可恢复状态；重新入库同内容文件会自动去重并修复。
- **扫描目录不可读**：确认运行账户有读权限：`sudo -u musicbox ls <dir>`；导入为复制语义，原目录保持只读访问即可。