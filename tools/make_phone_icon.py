#!/usr/bin/env python3
"""Адаптивная иконка для телефонов из desktop/build/icon.icns: фон продолжен до краёв,
потому что форму (круг, квадрат, «капля») вырезает сам Android. Нужны Pillow и numpy."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'phone/src/main/res/mipmap-xxxhdpi'
SIZE = 432      # 108dp для xxxhdpi
VISIBLE = 288   # 72dp — видимая часть, в неё вписан корпус иконки

icon = Image.open(ROOT / 'desktop/build/icon.icns').convert('RGBA').resize((1024, 1024), Image.LANCZOS)
solid = np.argwhere(np.asarray(icon)[..., 3] > 250)
(top, left), (bottom, right) = solid.min(0), solid.max(0)
body = np.asarray(icon.convert('RGB')).astype(float)
height, width = bottom - top, right - left

# Цвет фона по строкам: берём чистые места корпуса, где нет зелёной плашки и её тени.
rows = np.arange(top + height * 0.03, bottom - height * 0.03).astype(int)
def clean(y):
    part = (y - top) / height
    xs = slice(left + int(width * 0.3), left + int(width * 0.7)) if part < 0.2 or part > 0.86 else slice(left + int(width * 0.03), left + int(width * 0.07))
    return np.median(body[y, xs], axis=0)
colors = np.array([clean(y) for y in rows])
fits = [np.polyfit((rows - top) / height, colors[:, c], 3) for c in range(3)]

scale = VISIBLE / width
full = round(SIZE / scale)
t = np.clip((np.arange(full) - (full - height) / 2) / height, 0.03, 0.97)
gradient = np.stack([np.polyval(f, t) for f in fits], axis=1)[:, None, :].repeat(full, axis=1)
canvas = Image.fromarray(np.clip(gradient, 0, 255).astype('uint8'))

# Корпус кладём поверх с растушёванным краем, чтобы не было видно стыка.
crop = icon.convert('RGB').crop((left, top, right, bottom))
inset = round(width * 0.075)
mask = Image.new('L', crop.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((inset, inset, width - inset, height - inset), radius=round(width * 0.2), fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(inset / 3))
canvas.paste(crop, ((full - width) // 2, (full - height) // 2), mask)
canvas.resize((SIZE, SIZE), Image.LANCZOS).save(OUT / 'icon_background.png', optimize=True)

# Android 7: обычная картинка без адаптивной формы.
icon.crop((left - 24, top - 24, right + 24, bottom + 24)).resize((192, 192), Image.LANCZOS).save(OUT / 'icon.png', optimize=True)
