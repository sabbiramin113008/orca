#!/usr/bin/env python3
"""Encodes the frames written by e2e/tests/recording.spec.ts into the README GIF and a full-quality WebM.

  ORCA_REC_DIR=/tmp/orca-rec pnpm -C e2e exec playwright test tests/recording.spec.ts
  python3 -m pip install pillow
  python3 assets/encode-recording.py /tmp/orca-rec --gif assets/orca-demo.gif --webm assets/orca-demo.webm [--fps 15] [--width 960] [--colors 160] [--speed 1.0]

The WebM needs an ffmpeg with libvpx-vp9 and the mjpeg decoder (Playwright's bundled one qualifies; set FFMPEG to override).
"""
import argparse, glob, json, os, subprocess
from pathlib import Path
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument("dir")
ap.add_argument("--gif"); ap.add_argument("--webm")
ap.add_argument("--fps", type=int, default=15)
ap.add_argument("--width", type=int, default=960)
ap.add_argument("--colors", type=int, default=160)
ap.add_argument("--speed", type=float, default=1.0)
ap.add_argument("--crf", type=int, default=30)
a = ap.parse_args()

src = Path(a.dir)
tl = json.loads((src / "timeline.json").read_text())
frames = tl["frames"]
start, end = tl["start"], tl["end"]

def schedule(fps, speed=1.0):
    """For every tick of a constant-rate clock, the frame that was on screen (screencasts only emit on change)."""
    n = int((end - start) * fps / speed)
    out, j = [], 0
    for k in range(n):
        t = start + k * speed / fps
        while j + 1 < len(frames) and frames[j + 1]["t"] <= t:
            j += 1
        out.append(frames[j]["file"] if frames[j]["t"] <= t or j == 0 else frames[0]["file"])
    return out

if a.gif:
    fps = a.fps
    seq = schedule(fps)
    runs = []  # merge identical consecutive frames into one longer frame
    for f in seq:
        if runs and runs[-1][0] == f:
            runs[-1][1] += 1
        else:
            runs.append([f, 1])
    W = a.width
    first = Image.open(src / runs[0][0])
    H = round(first.height * W / first.width)
    imgs = [Image.open(src / f).convert("RGB").resize((W, H), Image.LANCZOS) for f, _ in runs]
    # a palette sampled across the whole recording keeps colours stable and lets Pillow store only changed regions
    step = max(1, len(imgs) // 24)
    sheet = Image.new("RGB", (W, H * len(imgs[::step])))
    for i, im in enumerate(imgs[::step]):
        sheet.paste(im, (0, i * H))
    pal = sheet.quantize(colors=a.colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in imgs]
    dur = [round(1000 * n / fps / a.speed) for _, n in runs]
    dur[-1] += 1200  # linger on the last frame before looping
    q[0].save(a.gif, save_all=True, append_images=q[1:], duration=dur, loop=0, optimize=False, disposal=1)
    print(f"{a.gif}: {os.path.getsize(a.gif) / 1e6:.1f} MB, {len(q)} frames, {sum(dur) / 1000:.1f} s, {W}x{H}")

if a.webm:
    ffmpeg = os.environ.get("FFMPEG") or sorted(glob.glob(os.path.expanduser("~/Library/Caches/ms-playwright/ffmpeg-*/ffmpeg-*")) + glob.glob(os.path.expanduser("~/.cache/ms-playwright/ffmpeg-*/ffmpeg-*")))[0]
    fps = 30
    stream = src / "stream.mjpeg"
    cache = {}
    with open(stream, "wb") as out:
        for f in schedule(fps, a.speed):
            out.write(cache.setdefault(f, (src / f).read_bytes()))
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(fps), "-c:v", "mjpeg", "-i", f"file:{stream}",
                    "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", str(a.crf), "-pix_fmt", "yuv420p", "-row-mt", "1", a.webm], check=True)
    stream.unlink()
    print(f"{a.webm}: {os.path.getsize(a.webm) / 1e6:.1f} MB")
