#!/usr/bin/env python3
"""Заменяет логотипы FreeTube на логотипы GreenTube в исходниках FreeTube.

    python3 desktop/branding.py путь/к/freetube

Создаёт иконку приложения для macOS (_icons/iconMac.icns), иконку окна
(_icons/iconColor.png) и логотипы в шапке для всех тем оформления
(_icons/icon*Small.svg, _icons/text*Small.svg). Нужен Pillow.
"""
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from make_icons import background, foreground  # noqa: E402

GREEN = "#16A34A"
GREEN_LIGHT = "#22C55E"
FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"


def mac_icon(size: int = 1024) -> Image.Image:
    """Иконка в стиле macOS: скруглённый квадрат 824/1024 с тенью."""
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


def colors(svg: str) -> list[str]:
    found = re.findall(r"fill:\s*(#[0-9a-fA-F]{3,8})", svg) + re.findall(r'fill="(#[0-9a-fA-F]{3,8})"', svg)
    return list(dict.fromkeys(found)) or ["#000000"]


def small_icon_svg(ring: str, play: str) -> str:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25" viewBox="0 0 25 25">'
        f'<circle cx="12.5" cy="12.5" r="10.6" fill="none" stroke="{ring}" stroke-width="2.6"/>'
        f'<path d="M10 7.9 17.4 12.5 10 17.1z" fill="{play}" stroke="{play}" '
        'stroke-width="1.6" stroke-linejoin="round"/></svg>'
    )


def wordmark_svg(first: str, second: str) -> str:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="49" viewBox="0 0 100 49">'
        f'<text x="1" y="33.5" font-family="{FONT}" font-weight="700" font-size="22" '
        'textLength="98" lengthAdjust="spacingAndGlyphs">'
        f'<tspan fill="{first}">Green</tspan><tspan fill="{second}">Tube</tspan></text></svg>'
    )


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    icons = Path(sys.argv[1]) / "_icons"
    if not icons.is_dir():
        sys.exit(f"Нет папки {icons}")

    big = mac_icon(1024)
    big.save(icons / "iconMac.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
    big.resize((512, 512), Image.LANCZOS).save(icons / "iconColor.png", optimize=True)

    count = 0
    for path in sorted(icons.glob("*Small.svg")):
        is_color = path.name in ("iconColorSmall.svg", "textColorSmall.svg")
        found = colors(path.read_text(encoding="utf-8"))
        first, second = (GREEN, GREEN_LIGHT) if is_color else (found[0], found[-1])
        if path.name.startswith("icon"):
            svg = small_icon_svg(first, second)
        elif path.name.startswith("text"):
            svg = wordmark_svg(first, second)
        else:
            continue
        path.write_text(svg, encoding="utf-8")
        count += 1

    print(f"GreenTube: иконка macOS и {count} логотипов записаны в {icons}")


if __name__ == "__main__":
    main()
