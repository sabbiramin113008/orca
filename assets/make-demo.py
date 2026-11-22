#!/usr/bin/env python3
"""Builds assets/orca-demo.gif from the frames recorded by e2e/tests/demo.spec.ts.

  ORCA_DEMO_DIR=/tmp/orca-demo pnpm -C e2e exec playwright test tests/demo.spec.ts
  python3 -m pip install pillow && python3 assets/make-demo.py /tmp/orca-demo assets/orca-demo.gif
"""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

src, out = Path(sys.argv[1]), Path(sys.argv[2])
W = 1000
FONTS = ["/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/SFNS.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
MONO = ["/System/Library/Fonts/Menlo.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"]

def font(paths, size):
    for p in paths:
        try:
            return ImageFont.truetype(p, size)
        except OSError:
            pass
    return ImageFont.load_default()

frames = json.loads((src / "captions.json").read_text())
first = Image.open(src / frames[0]["file"]).convert("RGB")
H = round(first.height * W / first.width)

def shot(name):
    return Image.open(src / name).convert("RGB").resize((W, H), Image.LANCZOS)

def centered(d, y, text, f, fill):
    w = d.textlength(text, font=f)
    d.text(((W - w) / 2, y), text, font=f, fill=fill)

def card(lines):
    im = Image.new("RGB", (W, H), (15, 23, 42))
    d = ImageDraw.Draw(im)
    steps = [round(f.size * 1.5) + 8 for _, f, _ in lines]
    y = (H - sum(steps)) / 2
    for (text, f, fill), step in zip(lines, steps):
        centered(d, y, text, f, fill)
        y += step
    return im

def captioned(im, text):
    im = im.copy()
    d = ImageDraw.Draw(im, "RGBA")
    f = font(FONTS, 24)
    w = d.textlength(text, font=f)
    x0, y0 = (W - w) / 2 - 22, H - 78
    d.rounded_rectangle([x0, y0, x0 + w + 44, y0 + 50], radius=25, fill=(15, 23, 42, 235))
    d.text((x0 + 22, y0 + 10), text, font=f, fill=(255, 255, 255))
    return im

title = card([("Orca", font(FONTS, 64), (255, 255, 255)),
              ("A local web console for AWS Emulator", font(FONTS, 28), (203, 213, 225)),
              ("npx orca-console", font(MONO, 30), (96, 165, 250))])
end = card([("npx orca-console", font(MONO, 44), (96, 165, 250)),
            ("S3 · DynamoDB · SQS · Lambda · CloudWatch Logs", font(FONTS, 26), (255, 255, 255)),
            ("Local only. No telemetry. Free and open source.", font(FONTS, 24), (148, 163, 184))])

seq = [(title, 2400)]
for f in frames:
    seq.append((captioned(shot(f["file"]), f["caption"]), f["ms"]))
seq.append((end, 3200))

out_frames, durations = [], []
for i, (im, ms) in enumerate(seq):
    out_frames.append(im); durations.append(ms)
    nxt = seq[(i + 1) % len(seq)][0]
    for a in (0.25, 0.5, 0.75):  # short cross-fade into the next scene
        out_frames.append(Image.blend(im, nxt, a)); durations.append(70)

pal = [f.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE) for f in out_frames]
pal[0].save(out, save_all=True, append_images=pal[1:], duration=durations, loop=0, optimize=True, disposal=1)
print(f"{out}: {out.stat().st_size / 1e6:.1f} MB, {len(out_frames)} frames, {sum(durations) / 1000:.1f} s")
