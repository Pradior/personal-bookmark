"""
从用户原始图生成整套图标 —— 只裁剪，不改图

原则（用户明确要求）：
  **只裁剪，中间图案不要动。**

所以这里没有：抠图、透明通道、圆角、填色、锐化、色彩增强。
只有三步：裁一个正方形 → 缩放到目标尺寸 → 存成 PNG/ICO。

正方形怎么定：以原图里图案（两张白卡 + 书签）的包围盒为准，
边长取较长的那一边，四周留 6% 余量，然后居中裁。
裁出来的就是原图那块像素，一个字节都没动过。

用法：
  python scripts/build-icons.py [源图路径]
  默认读 assets/icon-source.jpg
"""

import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "assets", "icon-source.jpg")
WEB = os.path.join(ROOT, "apps", "web", "public")
EXT = os.path.join(ROOT, "apps", "extension")

im = Image.open(SRC).convert("RGB")
W, H = im.size
arr = np.asarray(im).astype(np.int16)
r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

# 图案包围盒：青色书签 + 近白的卡片（背景是浅灰渐变，比卡片暗一档）
teal = (g > r + 18) & (g > 55) & (b > r)
mn = arr.min(axis=2)
mx = arr.max(axis=2)
card = (mn >= 248) & (mx - mn <= 6)
ys, xs = np.where(teal | card)
x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
print("图案包围盒:", (x0, y0, x1, y1), "尺寸", (x1 - x0, y1 - y0))

# 正方形：边长取长边 + 6% 余量，居中
side = int(max(x1 - x0, y1 - y0) * 1.06)
side = min(side, W, H)
cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
left = max(0, min(W - side, cx - side // 2))
top = max(0, min(H - side, cy - side // 2))
tile = im.crop((left, top, left + side, top + side))
print("裁切:", (left, top, side, side), "→", tile.size)


def at(size: int) -> Image.Image:
    """裁好的正方形缩放到目标尺寸；不做任何其它处理"""
    return tile.resize((size, size), Image.LANCZOS)


written = []


def save(img: Image.Image, name: str, dirpath: str = WEB) -> None:
    path = os.path.join(dirpath, name)
    img.save(path, "PNG", optimize=True)
    written.append((name, img.size, os.path.getsize(path)))


save(at(256), "logo.png")
save(at(32), "favicon-32x32.png")
save(at(16), "favicon-16x16.png")
save(at(180), "apple-touch-icon.png")
save(at(192), "android-chrome-192x192.png")
save(at(512), "android-chrome-512x512.png")

# ICO：以 48px 为底图生成 16/32/48 三帧（拿 16px 当底图往大放会糊）
sizes = [(16, 16), (32, 32), (48, 48)]
ico_path = os.path.join(WEB, "favicon.ico")
at(48).save(ico_path, format="ICO", sizes=sizes)
written.append(("favicon.ico", tuple(s[0] for s in sizes), os.path.getsize(ico_path)))

if os.path.isdir(EXT):
    save(at(32), "icon-32.png", EXT)
    save(at(192), "icon-192.png", EXT)

for name, size, n in written:
    print("  %-28s %-16s %8.1f KB" % (name, str(size), n / 1024))
