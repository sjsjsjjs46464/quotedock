"""生成 QuoteDock 图标（蓝色圆角方块 + 白色引号）。用法：python scripts/make_icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

out = Path(__file__).resolve().parent.parent / "icons"
out.mkdir(exist_ok=True)
S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=110, fill=(37, 99, 235, 255))
# 两个「❝」形引号：圆 + 尾巴
for cx in (190, 330):
    cy = 250
    d.ellipse([cx - 62, cy - 10, cx + 62, cy + 114], fill="white")
    d.polygon([(cx - 62, cy + 52), (cx + 10, cy - 110), (cx + 50, cy - 95), (cx + 8, cy + 30)], fill="white")
# 底部「停靠栏」横条
d.rounded_rectangle([110, 400, S - 110, 432], radius=16, fill=(191, 219, 254, 255))
for n in (16, 32, 48, 128):
    img.resize((n, n), Image.LANCZOS).save(out / f"icon{n}.png")
print("icons ->", out)
