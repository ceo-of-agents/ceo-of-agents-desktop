"""Encodes the frames render.mjs captured: MP4 (ffmpeg) and GIF (Pillow), and checks both.

encode.py WORK OUT                       build the two files
encode.py --extract WORK GIF DIR T...    write the GIF frame on screen at each T (ms) as DIR/at-TTTT.png
"""
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image

SIZE = 600


def gif_frames(path):
    """(start ms, RGB image, delay ms) of every frame."""
    im = Image.open(path)
    t = 0
    for i in range(im.n_frames):
        im.seek(i)
        d = im.info['duration']
        yield t, im.convert('RGB'), d
        t += d


def extract(path, folder, times, pad):
    frames = list(gif_frames(path))
    for t in times:
        img = [f for f in frames if f[0] <= t][-1][1]
        img.save(os.path.join(folder, f'at-{t:04d}.png' if pad else f'at-{t}.png'))


def nearest(img, palette):
    """Maps every colour to the nearest palette entry: exact, no dithering."""
    a = np.asarray(img, dtype=np.int32)
    keys = (a[..., 0] << 16) | (a[..., 1] << 8) | a[..., 2]
    uniq, inverse = np.unique(keys, return_inverse=True)
    rgb = np.stack([uniq >> 16, (uniq >> 8) & 255, uniq & 255], 1)
    index = np.concatenate([
        (((rgb[i:i + 4096, None, :] - palette[None]) ** 2) * np.array([2, 4, 3])).sum(2).argmin(1)
        for i in range(0, len(rgb), 4096)
    ]).astype(np.uint8)
    out = Image.fromarray(index[inverse].reshape(keys.shape), 'P')
    out.putpalette(palette.astype(np.uint8).tobytes())
    return out


def build(work, out):
    job = json.load(open(os.path.join(work, 'times.json')))
    times, duration = job['gif'], job['duration']
    mp4 = os.path.join(out, 'scheduled-arrived.mp4')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', str(job['fps']), '-i', os.path.join(work, 'mp4', '%04d.png'),
        '-vf', 'scale=in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p',
        '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '16',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-movflags', '+faststart', '-an', mp4,
    ], check=True)

    small = [Image.open(os.path.join(work, 'gif', f'{t}.png')).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS) for t in times]
    delays = [b - a for a, b in zip(times, times[1:] + [duration])]

    # One palette for the whole loop: the most frequent colours exactly (the flat areas), the rest from ffmpeg.
    counts = {}
    for img in small:
        for n, c in img.getcolors(SIZE * SIZE):
            counts[c] = counts.get(c, 0) + n
    frequent = [c for c, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:48]]
    strip = os.path.join(work, 'strip.png')
    sheet = Image.new('RGB', (SIZE * 10, SIZE * ((len(small) + 9) // 10)), frequent[0])
    for i, img in enumerate(small):
        sheet.paste(img, ((i % 10) * SIZE, (i // 10) * SIZE))
    sheet.save(strip)
    pal = os.path.join(work, 'palette.png')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', strip, '-vf', 'palettegen=max_colors=208:reserve_transparent=0:stats_mode=full', '-frames:v', '1', '-update', '1', pal], check=True)
    rest = [c for _, c in Image.open(pal).convert('RGB').getcolors(65536)]
    kept = [tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) for h in job['keep']]
    face = Image.open(job['picture']).convert('RGB')
    kept += [c for _, c in sorted(face.getcolors(face.width * face.height), reverse=True)[:7]]
    colours = list(dict.fromkeys(frequent + kept + rest))[:256]
    palette = np.array(colours + [colours[0]] * (256 - len(colours)), dtype=np.int32)

    paletted = [nearest(img, palette) for img in small]
    gif = os.path.join(out, 'scheduled-arrived.gif')
    paletted[0].save(gif, save_all=True, append_images=paletted[1:], duration=delays, loop=0, disposal=1, optimize=False)

    # Checks on what was written.
    frames = list(gif_frames(gif))
    total = sum(d for _, _, d in frames)
    error = 0.0
    worst = 0
    for t, img, _ in frames:
        src = np.asarray(small[times.index(t)], dtype=np.int16)
        diff = np.abs(np.asarray(img, dtype=np.int16) - src)
        error += diff.mean()
        worst = max(worst, int(diff.max()))
    print(f'gif: {len(frames)} frames, {total} ms, {os.path.getsize(gif)} bytes, mean colour error {error / len(frames):.3f}, max {worst}')
    print(f'gif: width x height x frames = {SIZE * SIZE * len(frames)} (limit 36152320); delays {sorted(set(d for _, _, d in frames))}')
    assert total == duration and len(frames) <= 100 and os.path.getsize(gif) < 8 * 1024 * 1024

    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,nb_frames:format=duration,size,nb_streams', '-of', 'compact', mp4], capture_output=True, text=True, check=True)
    print('mp4:', probe.stdout.strip())
    probe = subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames:format=duration,size', '-of', 'compact', gif], capture_output=True, text=True, check=True)
    print('gif ffprobe:', probe.stdout.strip())

    # Flashes: large luminance swings (relative luminance, 10% or more, darker side below 0.8) over a quarter of the frame.
    lum = []
    for i in range(round(duration * job['fps'] / 1000)):
        a = np.asarray(Image.open(os.path.join(work, 'mp4', f'{i:04d}.png')).convert('RGB').resize((150, 150), Image.BOX), dtype=np.float32) / 255
        a = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
        lum.append(a @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32))
    lum = np.stack(lum + lum[:1])  # with the loop's cut back to the start
    means = lum.mean((1, 2))
    step = np.diff(lum, axis=0)
    changed = (np.abs(step) >= 0.1).mean((1, 2))
    print(f'luminance: frame mean {means.min():.4f} to {means.max():.4f}, largest step of the mean {np.abs(np.diff(means)).max():.4f}; '
          f'largest share of the frame changing by 0.1 or more between two frames {changed.max():.3f}')

    # The landing of the hands: the drawn clock against the captured one, at 1200 px.
    a = np.asarray(Image.open(os.path.join(work, 'sheet', 'clock-drawn.png')).convert('RGB'), dtype=np.int16)
    b = np.asarray(Image.open(os.path.join(work, 'sheet', 'clock-captured.png')).convert('RGB'), dtype=np.int16)
    diff = np.abs(a - b).max(2)
    ys, xs = np.nonzero(diff > 24)
    box = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())) if len(xs) else None
    print(f'clock landing: max diff {int(diff.max())}, pixels differing by more than 24: {len(xs)} (box {box}), more than 96: {int((diff > 96).sum())}')

    extract(gif, os.path.join(work, 'sheet'), [0, 1900, 2800, 3700, 4300, 5200, 6500, 7800, 9500], False)


if sys.argv[1] == '--extract':
    extract(sys.argv[3], sys.argv[4], [int(t) for t in sys.argv[5:]], True)
else:
    build(sys.argv[1], sys.argv[2])
