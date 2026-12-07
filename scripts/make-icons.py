#!/usr/bin/env python3
"""生成 PWA 图标（web/public/icons/）：绿色圆角底 + 白色八分音符。"""
import os
import sys

try:
    from PIL import Image, ImageDraw
except ImportError:
    print("Pillow not available", file=sys.stderr)
    sys.exit(1)

OUT = os.path.join(os.path.dirname(__file__), '..', 'web', 'public', 'icons')
OUT = os.path.abspath(OUT)
os.makedirs(OUT, exist_ok=True)


def draw_note(d: ImageDraw.ImageDraw, cx: float, cy: float, s: float, color):
    """画一个八分音符：符头（椭圆）+ 符干 + 符尾。s 为整体尺寸基准。"""
    # 符头：倾斜椭圆（用多边形近似旋转椭圆）
    import math
    hw, hh = s * 0.30, s * 0.22
    pts = []
    for i in range(48):
        a = i / 48 * 2 * math.pi
        x = hw * math.cos(a)
        y = hh * math.sin(a)
        # 旋转 -20 度
        rx = x * math.cos(math.radians(-20)) - y * math.sin(math.radians(-20))
        ry = x * math.sin(math.radians(-20)) + y * math.cos(math.radians(-20))
        pts.append((cx + rx, cy + ry))
    d.polygon(pts, fill=color)
    # 符干
    stem_w = s * 0.075
    stem_x = cx + hw * 0.82
    d.rectangle([stem_x, cy - s * 1.05, stem_x + stem_w, cy - hh * 0.15], fill=color)
    # 符尾（贝塞尔近似：两段弧）
    flag = [
        (stem_x + stem_w, cy - s * 1.05),
        (stem_x + stem_w + s * 0.34, cy - s * 0.88),
        (stem_x + stem_w + s * 0.40, cy - s * 0.55),
        (stem_x + stem_w + s * 0.18, cy - s * 0.42),
        (stem_x + stem_w + s * 0.26, cy - s * 0.62),
        (stem_x + stem_w + s * 0.16, cy - s * 0.80),
        (stem_x + stem_w, cy - s * 0.82),
    ]
    d.polygon(flag, fill=color)


def make_icon(size: int, path: str, maskable: bool = False):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 背景：绿色渐变（近似：纯色 + 高光带）
    if maskable:
        d.rectangle([0, 0, size, size], fill=(29, 185, 84))
        pad = 0
    else:
        r = int(size * 0.22)
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=(24, 24, 28))
        d.rounded_rectangle([size * 0.06, size * 0.06, size * 0.94, size * 0.94], radius=int(r * 0.8), fill=(29, 185, 84))
        pad = size * 0.18
    # 音符（白色）
    cx = size / 2 - size * 0.06
    cy = size / 2 + size * 0.16
    s = (size - pad * 2) * 0.62
    draw_note(d, cx, cy, s, (255, 255, 255, 255))
    img.save(path)
    print('wrote', path)


make_icon(192, os.path.join(OUT, 'icon-192.png'))
make_icon(512, os.path.join(OUT, 'icon-512.png'))
make_icon(512, os.path.join(OUT, 'icon-maskable-512.png'), maskable=True)
make_icon(180, os.path.join(OUT, 'apple-touch-icon.png'))
make_icon(64, os.path.join(OUT, 'favicon-64.png'))
print('ICONS_DONE')