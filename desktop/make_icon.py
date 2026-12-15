#!/usr/bin/env python3
"""Рисует иконку GreenTube для macOS: desktop/build/icon.icns (+ icon.png).

    python3 desktop/make_icon.py

Рисунок общий с Android-версией (tools/make_icons.py). Нужен Pillow.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "tools"))
from make_icons import background, foreground  # noqa: E402


def mac_icon(size: int = 1024) -> Image.Image:
    """Иконка в стиле macOS: скруглённый квадрат 824/1024 с мягкой тенью."""
    body, radius, offset = round(size * 0.805), round(size * 0.18), round(size * 0.0975)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    mask = Image.new("L", (body, body), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, body - 1, body - 1], radius=radius, fill=255)

    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 90), (offset, offset + round(size * 0.012)), mask)
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(size * 0.012)))

    tile = background(body).convert("RGBA")
    tile.alpha_composite(foreground(body))
    canvas.paste(tile, (offset, offset), mask)
    return canvas


def main() -> None:
    out = HERE / "build"
    out.mkdir(exist_ok=True)
    icon = mac_icon(1024)
    icon.save(out / "icon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
    icon.resize((512, 512), Image.LANCZOS).save(out / "icon.png", optimize=True)
    print(f"Иконка записана в {out}")


if __name__ == "__main__":
    main()
