"""Hilfsskript: Farbprofil entlang einer Linie in einem Referenzbild (findet Kanten = Höhen/Breiten).
Aufruf: python profile.py <bild> v|h <x oder y> <von> <bis>"""
import sys
from PIL import Image

path, axis, pos, a, b = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
im = Image.open(path).convert("RGB")
prev = None
for i in range(a, b):
    p = im.getpixel((pos, i) if axis == "v" else (i, pos))
    if prev is None or sum(abs(p[k] - prev[k]) for k in range(3)) > 18:
        print(f"{i:5d}  #{p[0]:02x}{p[1]:02x}{p[2]:02x}")
    prev = p
