#!/usr/bin/env python3
"""Encodes the frames rendered by e2e/scripts/render-motion.mjs into assets/orca-demo.gif.

  node e2e/scripts/render-motion.mjs /tmp/orca-motion 24
  python3 -m pip install pillow && python3 assets/make-gif.py /tmp/orca-motion assets/orca-demo.gif [fps] [width] [colors]
"""
import sys
from pathlib import Path
from PIL import Image

src, out = Path(sys.argv[1]), Path(sys.argv[2])
fps = int(sys.argv[3]) if len(sys.argv) > 3 else 12
W = int(sys.argv[4]) if len(sys.argv) > 4 else 800
colors = int(sys.argv[5]) if len(sys.argv) > 5 else 96

files = sorted(src.glob("f*.png"))
step = max(1, round(24 / fps))
files = files[::step]
H = round(720 * W / 1280)
frames = [Image.open(f).convert("RGB").resize((W, H), Image.LANCZOS) for f in files]
# one palette for the whole animation keeps colours stable and lets frame differencing shrink the file
sheet = Image.new("RGB", (W, H * 6))
for i, f in enumerate(frames[:: max(1, len(frames) // 6)][:6]):
    sheet.paste(f, (0, i * H))
palette = sheet.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
pal = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
ms = round(1000 / fps)
pal[0].save(out, save_all=True, append_images=pal[1:], duration=ms, loop=0, optimize=False, disposal=1)
print(f"{out}: {out.stat().st_size / 1e6:.1f} MB, {len(pal)} frames, {len(pal) * ms / 1000:.1f} s, {W}x{H}")
