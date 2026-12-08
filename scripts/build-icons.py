"""
从透明底原图生成整套项目图标 —— 零裁剪、保留透明底

原则（用户明确要求）：
  **不要任何裁剪，底部透明色。**
  直接基于完整的 RGBA 源图按 Lanczos 等比缩放并输出各尺寸 PNG 与多帧 ICO。

用法：
  python scripts/build-icons.py [源图路径]
  默认读 assets/icon-source.png
"""

import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "assets", "icon-source.png")
WEB = os.path.join(ROOT, "apps", "web", "public")
EXT = os.path.join(ROOT, "apps", "extension")

im = Image.open(SRC).convert("RGBA")
W, H = im.size
print("源图:", SRC, "尺寸:", (W, H), "模式:", im.mode)


def at(size: int) -> Image.Image:
    """零裁剪等比缩放，保留完整透明通道"""
    if W == H:
        return im.resize((size, size), Image.LANCZOS)
    side = max(W, H)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - W) // 2, (side - H) // 2), im)
    return canvas.resize((size, size), Image.LANCZOS)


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

sizes = [(16, 16), (32, 32), (48, 48)]
ico_path = os.path.join(WEB, "favicon.ico")
at(48).save(ico_path, format="ICO", sizes=sizes)
written.append(("favicon.ico", tuple(s[0] for s in sizes), os.path.getsize(ico_path)))

if os.path.isdir(EXT):
    save(at(32), "icon-32.png", EXT)
    save(at(192), "icon-192.png", EXT)

for name, size, n in written:
    print("  %-28s %-16s %8.1f KB" % (name, str(size), n / 1024))
