#!/usr/bin/env python3
"""Делает иконку GreenTube для macOS: desktop/build/icon.icns (+ icon.png).

    python3 desktop/make_icon.py

Исходник — desktop/build/icon-source.png (квадратная картинка с прозрачным фоном).
Он вписывается в сетку иконок macOS: рисунок 824×824 на холсте 1024×1024 с тенью.
Нужен Pillow.
"""
from pathlib import Path

from PIL import Image, ImageFilter

BUILD = Path(__file__).resolve().parent / "build"
SOURCE = BUILD / "icon-source.png"


def mac_icon(size: int = 1024) -> Image.Image:
    art = Image.open(SOURCE).convert("RGBA")
    art = art.crop(art.getbbox())
    body = round(size * 0.805)
    art.thumbnail((body, body), Image.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    x, y = (size - art.width) // 2, (size - art.height) // 2

    # Мягкая тень, как у системных иконок.
    alpha = art.getchannel("A").point(lambda a: a * 90 // 255)
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 255), (x, y + round(size * 0.012)), alpha)
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(size * 0.012)))
    canvas.alpha_composite(art, (x, y))
    return canvas


def main() -> None:
    icon = mac_icon(1024)
    icon.save(BUILD / "icon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
    icon.resize((512, 512), Image.LANCZOS).save(BUILD / "icon.png", optimize=True)
    print(f"Иконка записана в {BUILD}")


if __name__ == "__main__":
    main()
