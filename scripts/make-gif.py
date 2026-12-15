"""把 record-demo.mjs 录下的帧合成 README 用的 GIF。

用法：python scripts/make-gif.py [en|zh，默认 en]    英文 → docs/，中文 → docs/zh/
- 按真实时间重采样成固定帧率（录屏接口只在画面变化时出帧，静止时用上一帧补足时长）
- 所有帧共用一套调色板，不抖动：画面不闪、文件也小
- 相邻相同的帧合并成一帧、延长停留时间
需要 Pillow。
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

root = Path(__file__).resolve().parent.parent
lang = 'zh' if len(sys.argv) > 1 and sys.argv[1] == 'zh' else 'en'
rec = root / 'dist' / 'rec' / lang
out = root / 'docs' / ('zh' if lang == 'zh' else '')
WIDTH = 880        # 输出宽度（README 正文大约这么宽）
CROP_LEFT = 240    # 左边一大块空白裁掉，字能大一点
FPS = 20
END_HOLD = 1.2     # 每段结尾多停一会儿再循环

for d in sorted(p for p in rec.iterdir() if (p / 'frames.json').exists()):
    meta = json.loads((d / 'frames.json').read_text(encoding='utf-8'))
    frames = meta['frames']
    sizes = {Image.open(d / f['file']).size for f in frames[::10]}
    if len(sizes) > 1:
        print(f'⚠ {d.name} 录到一半画面尺寸变了 {sizes}，建议重录')
    t0, t_end = frames[0]['t'], meta['end']
    # 重采样：每个时间点取当时最新的一帧
    picks, k, t = [], 0, t0
    while t <= t_end:
        while k + 1 < len(frames) and frames[k + 1]['t'] <= t:
            k += 1
        picks.append(k)
        t += 1 / FPS
    imgs, cache = [], {}
    for k in picks:
        if k not in cache:
            im = Image.open(d / frames[k]['file']).convert('RGB')
            im = im.crop((CROP_LEFT, 0, im.width, im.height))
            cache[k] = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
        imgs.append(cache[k])
    # 共用调色板：从均匀抽的几帧里取色
    sample = [imgs[i] for i in range(0, len(imgs), max(1, len(imgs) // 8))]
    strip = Image.new('RGB', (WIDTH, sum(im.height for im in sample)))
    y = 0
    for im in sample:
        strip.paste(im, (0, y))
        y += im.height
    pal = strip.quantize(colors=160, method=Image.Quantize.MEDIANCUT)
    q = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in imgs]
    # 合并相同的相邻帧
    out_frames, durs = [], []
    step = round(1000 / FPS)
    for im in q:
        if out_frames and ImageChops.difference(im.convert('RGB'), out_frames[-1].convert('RGB')).getbbox() is None:
            durs[-1] += step
        else:
            out_frames.append(im)
            durs.append(step)
    durs[-1] += int(END_HOLD * 1000)
    out.mkdir(parents=True, exist_ok=True)
    dst = out / f'{d.name}.gif'
    out_frames[0].save(dst, save_all=True, append_images=out_frames[1:], duration=durs, loop=0, optimize=True, disposal=1)
    print(f'{dst.name}: {len(out_frames)} 帧, {sum(durs) / 1000:.1f} 秒, {dst.stat().st_size / 1024:.0f} KB')
