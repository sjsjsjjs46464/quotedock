"""生成上架扩展商店要用的素材，放进 store/，并打一个商店用的 zip。

- store/logo-300.png         商店图标 300×300
- store/tile-440x280.png     小宣传图 440×280
- dist/QuoteDock-<版本>-store.zip   manifest.json 在 zip 根目录（商店要求），不含安装说明
截图（store/screenshot-*.png，1280×800）用录制脚本另外截：
  QD_H=800 QD_REC_OUT=<目录> node scripts/record-demo.mjs en，再挑几帧。
用法：python scripts/store-assets.py（需要 Pillow）
"""
import json
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent.parent
store = root / 'store'
store.mkdir(exist_ok=True)


def icon(size):
    """和 make_icons.py 同一个图标，按需要的尺寸缩放"""
    S = 512
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([16, 16, S - 16, S - 16], radius=110, fill=(37, 99, 235, 255))
    for cx in (190, 330):
        cy = 250
        d.ellipse([cx - 62, cy - 10, cx + 62, cy + 114], fill='white')
        d.polygon([(cx - 62, cy + 52), (cx + 10, cy - 110), (cx + 50, cy - 95), (cx + 8, cy + 30)], fill='white')
    d.rounded_rectangle([110, 400, S - 110, 432], radius=16, fill=(191, 219, 254, 255))
    return img.resize((size, size), Image.LANCZOS)


def font(size, bold=False):
    for name in (['segoeuib.ttf', 'arialbd.ttf'] if bold else ['segoeui.ttf', 'arial.ttf']):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


icon(300).save(store / 'logo-300.png')

# 小宣传图：浅色底 + 图标 + 名字 + 一句话
tile = Image.new('RGB', (440, 280), (246, 248, 252))
d = ImageDraw.Draw(tile)
tile.paste(icon(96), (36, 52), icon(96))
d.text((148, 62), 'QuoteDock', font=font(38, True), fill=(23, 24, 28))
d.text((150, 112), 'Multi-quote for AI chats', font=font(18), fill=(84, 92, 108))
chips = ['“ the stronger the background blur', '“ use a tripod with a low ISO']
y = 178
for c in chips:
    w = d.textlength(c, font=font(15)) + 26
    d.rounded_rectangle([36, y, 36 + w, y + 30], radius=15, fill=(232, 239, 253))
    d.text((49, y + 6), c, font=font(15), fill=(31, 53, 112))
    y += 40
tile.save(store / 'tile-440x280.png')

# 商店用 zip：manifest 在根目录
version = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))['version']
files = ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'LICENSE', 'PRIVACY.md',
         'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png',
         '_locales/en/messages.json', '_locales/zh_CN/messages.json', '_locales/zh_TW/messages.json']
out = root / 'dist' / f'QuoteDock-{version}-store.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(root / f, f)
print('store ->', store)
print(out, out.stat().st_size, 'bytes')
