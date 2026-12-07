#!/bin/bash
# 生成测试用音频素材（server/test/fixtures/）
# - 带完整标签+封面+内嵌歌词的 MP3/FLAC
# - 无标签曲目（待完善测试）
# - 损坏文件、非音乐文件（拒收/忽略测试）
# 幂等：重复运行会重新生成。
set -euo pipefail
cd "$(dirname "$0")/.."
FIX=server/test/fixtures
mkdir -p "$FIX"

FF=ffmpeg
PY=/Users/yiba/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3
[ -x "$PY" ] || PY=python3

# ---------- 封面图（PIL 生成，300x300） ----------
$PY - "$FIX/cover.jpg" "$FIX/cover.png" <<'EOF'
import sys
from PIL import Image, ImageDraw
def make(path, size, base, accent):
    img = Image.new('RGB', (size, size), base)
    d = ImageDraw.Draw(img)
    # 对角渐变近似：画多条斜带
    for i in range(0, size * 2, 24):
        d.line([(i, 0), (0, i)], fill=accent, width=10)
    d.ellipse([size*0.28, size*0.28, size*0.72, size*0.72], fill=(245, 245, 240))
    d.ellipse([size*0.44, size*0.44, size*0.56, size*0.56], fill=base)
    # 符尾
    d.rectangle([size*0.55, size*0.30, size*0.585, size*0.62], fill=(30, 30, 35))
    img.save(path, quality=92)
make(sys.argv[1], 300, (29, 185, 84), (22, 100, 50))    # Spotify 绿调
make(sys.argv[2], 300, (80, 60, 160), (50, 38, 110))
EOF

# ---------- 1) 完整标签 MP3（周杰伦/范特西/简单爱 + 封面 + 内嵌歌词） ----------
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=440:duration=3" \
  -i "$FIX/cover.jpg" \
  -map 0:a -map 1:v \
  -c:a libmp3lame -b:a 192k -c:v mjpeg \
  -disposition:v attached_pic \
  -id3v2_version 3 \
  -metadata title="简单爱" -metadata artist="周杰伦" -metadata album="范特西" \
  -metadata track="1/10" -metadata date="2001" -metadata genre="Pop" \
  -metadata lyrics="[00:00.00]简单爱 - 周杰伦
[00:01.00]说好了不哭 你说你不怕
[00:02.00][test fixture lyrics]" \
  "$FIX/jay_fantei_01.mp3"

# ---------- 2) FLAC（周杰伦/范特西/以父之名 + 封面 + 内嵌歌词） ----------
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=550:duration=3" \
  -i "$FIX/cover.png" \
  -map 0:a -map 1:v \
  -c:a flac -c:v png \
  -disposition:v attached_pic \
  -metadata title="以父之名" -metadata artist="周杰伦" -metadata album="范特西" \
  -metadata track="2/10" -metadata date="2001" \
  -metadata lyrics="[00:00.00]以父之名 - 周杰伦
[00:01.00]虔诚的谎言 被反复默念" \
  "$FIX/jay_fantei_02.flac"

# ---------- 3) MP3 无歌词（同专辑第三首） ----------
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=660:duration=2.5" \
  -c:a libmp3lame -b:a 192k \
  -id3v2_version 3 \
  -metadata title="停止循环" -metadata artist="周杰伦" -metadata album="范特西" \
  -metadata track="3/10" -metadata date="2001" \
  "$FIX/jay_fantei_03.mp3"

# ---------- 4) 无任何标签的 MP3（待完善测试：歌名用文件名兜底） ----------
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=770:duration=2" \
  -c:a libmp3lame -b:a 128k \
  "$FIX/notag_track.mp3"

# ---------- 4b) 另外两个无标签 MP3（不同内容，文件名冲突加序号测试用） ----------
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=880:duration=2" \
  -c:a libmp3lame -b:a 128k \
  "$FIX/notag_a.mp3"
$FF -y -loglevel error \
  -f lavfi -i "sine=frequency=990:duration=2.2" \
  -c:a libmp3lame -b:a 128k \
  "$FIX/notag_b.mp3"

# ---------- 5) 非音乐文件（扫描应忽略；上传应拒收） ----------
echo "这不是音乐文件" > "$FIX/notes.txt"

# ---------- 6) 损坏文件：.mp3 扩展名但内容非法（magic 校验拒收测试） ----------
head -c 2048 /dev/urandom > "$FIX/corrupt.mp3"

# ---------- 7) 扩展名不符：FLAC 内容命名为 .mp3 ----------
cp "$FIX/jay_fantei_02.flac" "$FIX/mismatched.mp3"

echo "fixtures generated:"
ls -la "$FIX" | grep -v '^total\|^d'