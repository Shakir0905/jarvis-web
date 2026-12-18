"""Jarvis web icons: dark haze, glowing ice ring (Ice palette, no purple). python3 tools/make_icons.py"""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
ICE = (143, 216, 255)


def draw(size: int, scale: float) -> Image.Image:
    S = size * 4
    img = Image.new("RGB", (S, S), (5, 8, 13))
    haze = Image.new("RGB", (S, S), (0, 0, 0))
    hd = ImageDraw.Draw(haze)
    c = S / 2
    for r, col in ((0.62, (10, 34, 54)), (0.45, (14, 52, 82)), (0.3, (20, 70, 110))):
        rr = S * r * scale
        hd.ellipse((c - rr, c - rr, c + rr, c + rr), fill=col)
    img = Image.blend(img, haze.filter(ImageFilter.GaussianBlur(S * 0.08)), 0.75)

    glow = Image.new("RGB", (S, S), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    R, w = S * 0.30 * scale, S * 0.035 * scale
    gd.ellipse((c - R, c - R, c + R, c + R), outline=(94, 196, 255), width=int(w * 2.2))
    r2 = S * 0.17 * scale
    gd.ellipse((c - r2, c - r2, c + r2, c + r2), outline=(60, 150, 210), width=int(w * 1.4))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.03))
    img = ImageChops.add(img, glow)

    d = ImageDraw.Draw(img)
    d.ellipse((c - R, c - R, c + R, c + R), outline=ICE, width=int(w))
    d.ellipse((c - r2, c - r2, c + r2, c + r2), outline=(110, 190, 235), width=int(w * 0.55))
    dot = S * 0.045 * scale
    d.ellipse((c - dot, c - dot, c + dot, c + dot), fill=(225, 245, 255))
    return img.resize((size, size), Image.LANCZOS)


OUT.mkdir(exist_ok=True)
draw(192, 1.0).save(OUT / "icon-192.png")
draw(512, 1.0).save(OUT / "icon-512.png")
draw(512, 0.78).save(OUT / "maskable-512.png")
