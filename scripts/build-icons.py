"""
从用户原始图（1024×1024）生成整套图标 —— v3（最终方案）

前两版都想把书签"抠"成透明 glyph，结果都不好看：
  - 书签边缘本身带一圈**高光**（原图设计的立体感，像素值 (191,217,219)），
    落在透明背景上就变成白边，无论怎么腐蚀都像是抠图残留
  - 缩放 RGBA 时 PIL 不做预乘，透明区的白卡颜色会渗到边缘，又添一层毛边

所以放弃抠图，直接**用原图像素裁方形贴图**——这才是"用我的原始图标"。

两种裁切范围：
  - 大图标（PWA / apple-touch）：保留完整的"两张白卡 + 书签"构图，四周留 12% 余量
  - 小图标（favicon / 扩展 / logo）：居中裁到书签附近，否则 16px 下书签只有 6px 宽，
    根本认不出是什么
"""

import os

import numpy as np
from PIL import Image, ImageDraw

import sys

# 原图存在仓库里（assets/icon-source.jpg），保证换台机器也能重跑
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "assets", "icon-source.jpg")
WEB = r"C:\Users\ZHF\Documents\deepseek-harness\default-workspace\personal-bookmark\apps\web\public"
EXT = r"C:\Users\ZHF\Documents\deepseek-harness\default-workspace\personal-bookmark\apps\extension"

im = Image.open(SRC).convert("RGB")
W, H = im.size
arr = np.asarray(im).astype(np.int16)
r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

# 青色书签：严格阈值（放宽会把投影也算进来）
teal = (g > r + 18) & (g > 55) & (b > r)
ys, xs = np.where(teal)
bx0, by0, bx1, by1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
print("bookmark bbox:", (bx0, by0, bx1, by1), "size", (bx1 - bx0, by1 - by0))

# 整幅构图（白卡 + 书签）
mn = arr.min(axis=2)
mx = arr.max(axis=2)
white_card = (mn >= 248) & (mx - mn <= 6)
cys, cxs = np.where(teal | white_card)
cx0, cy0, cx1, cy1 = int(cxs.min()), int(cys.min()), int(cxs.max()), int(cys.max())
print("artwork bbox:", (cx0, cy0, cx1, cy1), "size", (cx1 - cx0, cy1 - cy0))


def square_crop(cx: int, cy: int, side: int) -> Image.Image:
    """以 (cx,cy) 为中心裁正方形，越界时夹回图内"""
    side = min(side, W, H)
    left = max(0, min(W - side, cx - side // 2))
    top = max(0, min(H - side, cy - side // 2))
    return im.crop((left, top, left + side, top + side))


# 大图：完整构图 + 12% 余量
art_cx, art_cy = (cx0 + cx1) // 2, (cy0 + cy1) // 2
full = square_crop(art_cx, art_cy, int(max(cx1 - cx0, cy1 - cy0) * 1.12))
print("full tile:", full.size)

# 小图：居中到书签，边长取书签高度的 1.15 倍（四周留一点白卡边）
book_cx, book_cy = (bx0 + bx1) // 2, (by0 + by1) // 2
book = square_crop(book_cx, book_cy, int((by1 - by0) * 1.15))
print("book tile:", book.size)


def resize(src: Image.Image, size: int) -> Image.Image:
    return src.resize((size, size), Image.LANCZOS)


def rounded(img: Image.Image, radius_ratio: float = 0.22) -> Image.Image:
    """
    加圆角。PWA / apple-touch 会自己加遮罩，但浏览器标签页、
    扩展工具栏不会 —— 方角白块在深色工具栏上很难看，所以统一加一点圆角。
    """
    size = img.size[0]
    mask = Image.new("L", (size * 4, size * 4), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(
        (0, 0, size * 4 - 1, size * 4 - 1), radius=int(size * 4 * radius_ratio), fill=255
    )
    mask = mask.resize((size, size), Image.LANCZOS)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


written = []


def save(img: Image.Image, name: str, dirpath: str = WEB) -> None:
    path = os.path.join(dirpath, name)
    img.save(path, "PNG", optimize=True)
    written.append((name, img.size, os.path.getsize(path)))


# logo：侧栏 26px、登录页 64px 都用它，用书签裁切（否则 26px 下书签太小）
save(rounded(resize(book, 256)), "logo.png")
save(rounded(resize(book, 32)), "favicon-32x32.png")
save(rounded(resize(book, 16), 0.18), "favicon-16x16.png")
save(resize(full, 180), "apple-touch-icon.png")
save(resize(full, 192), "android-chrome-192x192.png")
save(resize(full, 512), "android-chrome-512x512.png")

ico = os.path.join(WEB, "favicon.ico")
sizes = [(16, 16), (32, 32), (48, 48)]
# 底图必须取最大尺寸（48），让 PIL 从大往小缩：
# 拿 16px 当底图再往 32/48 放大会糊。
frames = [rounded(resize(book, s[0]), 0.18 if s[0] <= 16 else 0.22) for s in sizes]
base_ico = frames[-1]  # 48px
base_ico.save(ico, format="ICO", sizes=sizes, append_images=frames[:-1])
written.append(("favicon.ico", tuple(s[0] for s in sizes), os.path.getsize(ico)))

if os.path.isdir(EXT):
    save(rounded(resize(book, 32)), "icon-32.png", EXT)
    save(rounded(resize(book, 192)), "icon-192.png", EXT)

for name, size, n in written:
    print("  %-28s %-16s %8.1f KB" % (name, str(size), n / 1024))
