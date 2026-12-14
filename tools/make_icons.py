#!/usr/bin/env python3
"""Генерирует иконку GreenTube в формате, который ждёт патч ReVanced «Custom branding».

Результат: branding/icon/mipmap-*/revanced_adaptive_{background,foreground}_custom.png
и превью branding/preview.png. Нужен Pillow: pip install pillow
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "branding" / "icon"

# Размеры из BaseCustomBrandingPatch.kt (revanced-patches).
SIZES = {
    "mipmap-mdpi": 108,
    "mipmap-hdpi": 162,
    "mipmap-xhdpi": 216,
    "mipmap-xxhdpi": 324,
    "mipmap-xxxhdpi": 432,
}

GREEN_TOP = (34, 197, 94)     # #22C55E
GREEN_BOTTOM = (21, 128, 61)  # #15803D
SS = 4  # суперсэмплинг для гладких краёв


def background(size: int) -> Image.Image:
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(size - 1, 1)
        color = tuple(round(a + (b - a) * t) for a, b in zip(GREEN_TOP, GREEN_BOTTOM))
        draw.line([(0, y), (size, y)], fill=color)
    return img


def foreground(size: int) -> Image.Image:
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    white = (255, 255, 255, 255)
    c = s / 2
    # Адаптивная иконка: видимая «безопасная» зона — центральные 66 %.
    r = s * 0.27
    draw.ellipse([c - r, c - r, c + r, c + r], outline=white, width=round(s * 0.045))
    # Скруглённый треугольник «play»: заливка + толстый контур со скруглёнными углами.
    tr = s * 0.12
    pts = [(c - tr * 0.55, c - tr), (c - tr * 0.55, c + tr), (c + tr * 1.0, c)]
    draw.polygon(pts, fill=white)
    draw.line(pts + [pts[0]], fill=white, width=round(s * 0.05), joint="curve")
    for x, y in pts:
        k = s * 0.025
        draw.ellipse([x - k, y - k, x + k, y + k], fill=white)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    for folder, size in SIZES.items():
        d = OUT / folder
        d.mkdir(parents=True, exist_ok=True)
        background(size).save(d / "revanced_adaptive_background_custom.png", optimize=True)
        foreground(size).save(d / "revanced_adaptive_foreground_custom.png", optimize=True)

    # Превью для README: круглая маска как у лаунчера.
    size = 256
    bg = background(size).convert("RGBA")
    bg.alpha_composite(foreground(size))
    mask = Image.new("L", (size * SS, size * SS), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size * SS - 1, size * SS - 1], fill=255)
    preview = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    preview.paste(bg, (0, 0), mask.resize((size, size), Image.LANCZOS))
    preview.save(ROOT / "branding" / "preview.png", optimize=True)
    print(f"Иконки записаны в {OUT}")


if __name__ == "__main__":
    main()
