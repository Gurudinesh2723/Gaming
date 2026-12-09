"""Bake static, tileable textures for the Smash / Knockout renderers (never generated at runtime).
Usage: python backend/scripts/bake-game-textures.py  → frontend/public/textures/games/*
Also writes 960px poster variants of /brand/games/{smash,knockout,spin}.jpg.
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PUB = os.path.join(ROOT, 'frontend', 'public')
OUT = os.path.join(PUB, 'textures', 'games')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)


def spectral(n, beta, seed=None, aniso=(1.0, 1.0)):
    """tileable 1/f^beta noise in [0,1]"""
    r = np.random.default_rng(seed) if seed is not None else rng
    w = r.standard_normal((n, n))
    F = np.fft.fft2(w)
    fy = np.fft.fftfreq(n)[:, None] * aniso[1]
    fx = np.fft.fftfreq(n)[None, :] * aniso[0]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1
    F = F / (f ** beta)
    F[0, 0] = 0
    out = np.real(np.fft.ifft2(F))
    out -= out.min()
    out /= out.max()
    return out


def band(n, lo, hi, seed):
    r = np.random.default_rng(seed)
    F = np.fft.fft2(r.standard_normal((n, n)))
    fy = np.fft.fftfreq(n)[:, None] * n
    fx = np.fft.fftfreq(n)[None, :] * n
    f = np.sqrt(fx * fx + fy * fy)
    F = F * ((f >= lo) & (f <= hi))
    out = np.real(np.fft.ifft2(F))
    out -= out.min(); out /= out.max()
    return out


def worley_edges(n, cells, seed):
    """tileable voronoi edge distance (F2-F1), small = crack"""
    r = np.random.default_rng(seed)
    pts = r.random((cells, 2)) * n
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    d1 = np.full((n, n), 1e9, np.float32); d2 = np.full((n, n), 1e9, np.float32)
    for ox in (-n, 0, n):
        for oy in (-n, 0, n):
            for p in pts:
                d = np.hypot(xx - (p[0] + ox), yy - (p[1] + oy))
                m = d < d1
                d2 = np.where(m, d1, np.minimum(d2, d))
                d1 = np.where(m, d, d1)
    return d2 - d1


def normal_from_height(h, strength):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    nz = np.ones_like(h)
    l = np.sqrt(gx * gx + gy * gy + nz * nz)
    nx, ny, nz = -gx / l, gy / l, nz / l
    rgb = np.stack([(nx * 0.5 + 0.5), (ny * 0.5 + 0.5), (nz * 0.5 + 0.5)], -1)
    return Image.fromarray((rgb * 255).clip(0, 255).astype(np.uint8))


def save_rgb(arr, name, q=86):
    Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, optimize=True)


def lerp(a, b, t):
    return a + (b - a) * t[..., None]


def col(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


N = 1024

# ---------------------------------------------------------------- mud
h = spectral(N, 1.6, 1) * 0.7 + spectral(N, 1.1, 2) * 0.3
ruts = band(N, 2, 5, 3)
wet = smooth(0.42, 0.30, h)  # low areas hold water
c = lerp(np.broadcast_to(col('#2a1a10'), (N, N, 3)), np.broadcast_to(col('#5a3d26'), (N, N, 3)), h)
c = lerp(c, np.broadcast_to(col('#1b120b'), (N, N, 3)), wet * 0.75)
grit = spectral(N, 0.6, 4)
c = c * (0.85 + 0.3 * grit[..., None])
save_rgb(c, 'mud_albedo.jpg')
normal_from_height(h * 0.8 + grit * 0.06, 28).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'mud_normal.jpg'), quality=85)
rough = 0.85 - wet * 0.72 + grit * 0.06
Image.fromarray((np.clip(rough, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(os.path.join(OUT, 'mud_rough.jpg'), quality=88)

# ---------------------------------------------------------------- sand
yy, xx = np.mgrid[0:N, 0:N] / N
warp = spectral(N, 2.0, 11)
ripple = 0.5 + 0.5 * np.sin((yy * 22 + warp * 3.0 + xx * 2) * 2 * np.pi)
dune = spectral(N, 2.2, 12)
fine = spectral(N, 0.4, 13)
h = dune * 0.6 + ripple * 0.12 + fine * 0.05
c = lerp(np.broadcast_to(col('#a8743c'), (N, N, 3)), np.broadcast_to(col('#e3b46d'), (N, N, 3)), np.clip(dune * 0.8 + ripple * 0.25, 0, 1))
c = c * (0.9 + 0.2 * fine[..., None])
save_rgb(c, 'sand_albedo.jpg')
normal_from_height(h, 22).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'sand_normal.jpg'), quality=85)
Image.fromarray((np.clip(0.92 - fine * 0.08, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(os.path.join(OUT, 'sand_rough.jpg'), quality=88)

# ---------------------------------------------------------------- ice
cr = worley_edges(512, 26, 21)
cr = np.array(Image.fromarray(cr.astype(np.float32)).resize((N, N), Image.BILINEAR))
cracks = smooth(3.0, 0.4, cr)
cl = spectral(N, 1.7, 22)
frost = spectral(N, 0.9, 23)
c = lerp(np.broadcast_to(col('#7fa6c4'), (N, N, 3)), np.broadcast_to(col('#dceaf5'), (N, N, 3)), np.clip(cl * 0.7 + frost * 0.4, 0, 1))
c = lerp(c, np.broadcast_to(col('#f4fbff'), (N, N, 3)), cracks * 0.8)
save_rgb(c, 'ice_albedo.jpg')
normal_from_height(cl * 0.2 - cracks * 0.15 + frost * 0.05, 18).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'ice_normal.jpg'), quality=85)
Image.fromarray((np.clip(0.06 + frost * 0.25 + cracks * 0.4, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(os.path.join(OUT, 'ice_rough.jpg'), quality=88)

# ---------------------------------------------------------------- scrapyard (packed dirt + gravel + oil)
h = spectral(N, 1.4, 31)
gravel = spectral(N, 0.2, 32)
oil = smooth(0.70, 0.82, spectral(N, 2.0, 33))
c = lerp(np.broadcast_to(col('#3c3730'), (N, N, 3)), np.broadcast_to(col('#6d6253'), (N, N, 3)), h)
c = c * (0.75 + 0.5 * gravel[..., None])
c = lerp(c, np.broadcast_to(col('#0d0c0b'), (N, N, 3)), oil * 0.85)
save_rgb(c, 'scrap_albedo.jpg')
normal_from_height(h * 0.4 + gravel * 0.25, 22).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'scrap_normal.jpg'), quality=85)
Image.fromarray((np.clip(0.9 - oil * 0.65 - gravel * 0.1, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(os.path.join(OUT, 'scrap_rough.jpg'), quality=88)

# ---------------------------------------------------------------- asphalt (wet, puddles)
agg = spectral(N, 0.05, 41)
big = spectral(N, 1.8, 42)
puddle = smooth(0.62, 0.70, big)
c = np.broadcast_to(col('#1a1c20'), (N, N, 3)) * (0.7 + 0.6 * agg[..., None])
c = lerp(c, np.broadcast_to(col('#08090b'), (N, N, 3)), puddle * 0.8)
save_rgb(c, 'asphalt_albedo.jpg')
normal_from_height(agg * 0.6 * (1 - puddle), 10).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'asphalt_normal.jpg'), quality=85)
Image.fromarray((np.clip(0.55 - puddle * 0.5 + agg * 0.15 - big * 0.15, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(os.path.join(OUT, 'asphalt_rough.jpg'), quality=88)

# ---------------------------------------------------------------- sky clouds strip (grayscale, tileable in x)
W, H = 2048, 512
cl = spectral(2048, 1.9, 51, aniso=(1.0, 2.6))[:H, :]
cl2 = spectral(2048, 1.2, 52, aniso=(1.0, 3.0))[:H, :]
yy = np.linspace(0, 1, H)[:, None]
dens = smooth(0.45, 0.8, cl * 0.75 + cl2 * 0.35) * smooth(0.95, 0.35, yy) * smooth(0.0, 0.25, yy)
Image.fromarray((dens * 255).astype(np.uint8)).save(os.path.join(OUT, 'clouds.png'), optimize=True)

# ---------------------------------------------------------------- smoke puff (alpha sprite)
S = 128
yy, xx = np.mgrid[0:S, 0:S] / S - 0.5
r = np.sqrt(xx * xx + yy * yy) * 2
n = spectral(S, 1.4, 61)
a = smooth(1.0, 0.25, r + (n - 0.5) * 0.5) * (0.55 + 0.45 * n)
img = np.dstack([np.full((S, S), 255), np.full((S, S), 255), np.full((S, S), 255), (a * 255)]).astype(np.uint8)
Image.fromarray(img, 'RGBA').save(os.path.join(OUT, 'puff.png'), optimize=True)

# ---------------------------------------------------------------- barrier (red/white hazard concrete, grimy)
BW, BH = 512, 128
img = Image.new('RGB', (BW, BH), (226, 222, 214))
d = ImageDraw.Draw(img)
for x in range(-BH, BW + BH, 96):
    d.polygon([(x, BH), (x + 48, BH), (x + 48 + BH, 0), (x + BH, 0)], fill=(176, 26, 30))
arr = np.asarray(img).astype(np.float32) / 255
g = spectral(512, 1.3, 71)[:BH, :BW]
g2 = spectral(512, 0.5, 72)[:BH, :BW]
yy = np.linspace(0, 1, BH)[:, None]
dirt = np.clip(g * 0.9 + yy * 0.6 - 0.35, 0, 1)
arr = lerp(arr, np.broadcast_to(col('#3a2a1e'), arr.shape), dirt * 0.8) * (0.85 + 0.2 * g2[..., None])
save_rgb(arr, 'barrier.jpg')

# ---------------------------------------------------------------- ring canvas (ProxPlay logo)
CS = 1024
yy, xx = np.mgrid[0:CS, 0:CS] / CS
base = np.broadcast_to(col('#11151d'), (CS, CS, 3)).copy()
weave = 0.92 + 0.08 * (np.sin(xx * CS * 1.4) * np.sin(yy * CS * 1.4))
grain = spectral(CS, 0.9, 81)
canvas = base * (weave * (0.85 + 0.3 * grain))[..., None]
img = Image.fromarray((np.clip(canvas, 0, 1) * 255).astype(np.uint8))
d = ImageDraw.Draw(img, 'RGBA')
# border band + corner triangles (blue / orange corners)
m = 34
d.rectangle([m, m, CS - m, CS - m], outline=(200, 208, 220, 70), width=4)
d.polygon([(0, 0), (190, 0), (0, 190)], fill=(36, 120, 255, 110))
d.polygon([(CS, CS), (CS - 190, CS), (CS, CS - 190)], fill=(255, 99, 45, 110))
d.ellipse([CS / 2 - 300, CS / 2 - 300, CS / 2 + 300, CS / 2 + 300], outline=(200, 208, 220, 40), width=3)
word = Image.open(os.path.join(PUB, 'brand', 'proxplay-wordmark.png')).convert('RGBA')
ww = 480
word = word.resize((ww, int(word.height * ww / word.width)), Image.LANCZOS)
img.paste(word, (int(CS / 2 - ww / 2), int(CS / 2 - word.height / 2)), word)
try:
    f = ImageFont.truetype('C:/Windows/Fonts/bahnschrift.ttf', 34)
    t = 'K N O C K O U T'
    tw = d.textlength(t, font=f)
    d.text((CS / 2 - tw / 2, CS / 2 + word.height / 2 + 6), t, fill=(255, 140, 70, 200), font=f)
except Exception as e:
    print('font', e)
img.save(os.path.join(OUT, 'ring_canvas.jpg'), quality=90)

# ---------------------------------------------------------------- posters (960w)
for name in ('smash', 'knockout', 'spin'):
    src = os.path.join(PUB, 'brand', 'games', f'{name}.jpg')
    im = Image.open(src)
    im.resize((960, int(im.height * 960 / im.width)), Image.LANCZOS).save(os.path.join(PUB, 'brand', 'games', f'{name}-960.jpg'), quality=84, optimize=True)

print('ok', sorted(os.listdir(OUT)))
