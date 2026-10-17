"""Misst Farben und Schriftgrößen in den UI-Referenzbildern (docs/ui-reference).

Koordinaten sind Originalpixel der Bilder. Die Vollbild-Screenshots (2559×1439) stammen von einem
Bildschirm mit 100 % Windows-Skalierung (gleicher Rechner, unsere WebView meldet devicePixelRatio 1),
also gilt: 1 Bildpixel = 1 CSS-Pixel. Ausgabe: Markdown-Tabellen für MEASUREMENTS.md.

Aufruf: python scripts/ui-measure/measure.py
"""

import sys
from pathlib import Path
from statistics import median

from PIL import Image

REF = Path(__file__).resolve().parents[2] / "docs" / "ui-reference"
EDITOR = "Screenshot 2026-10-16 174745.png"  # Editor mit Videoclip, Inspector „Video“
TL = "timeline2.png"  # Timeline-Ausschnitt mit zwei Clips


def load(name: str) -> Image.Image:
    return Image.open(REF / name).convert("RGB")


def hexc(c) -> str:
    return "#{:02x}{:02x}{:02x}".format(*c)


def area_median(im, x, y, r=2):
    px = [im.getpixel((i, j)) for i in range(x - r, x + r + 1) for j in range(y - r, y + r + 1)]
    return tuple(int(median(p[k] for p in px)) for k in range(3))


def lum(c) -> float:
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def text_color(im, box):
    """Helligkeit der Schrift: Median der hellsten 6 % als Grauwert. ClearType färbt Kanten,
    daher Grau statt Farbe (UI-Schrift ist in der Vorlage neutral grau/weiß)."""
    x0, y0, x1, y1 = box
    px = sorted((im.getpixel((i, j)) for i in range(x0, x1) for j in range(y0, y1)), key=lum)
    top = px[int(len(px) * 0.94) :]
    g = int(median(lum(p) for p in top))
    return (g, g, g)


def accent_color(im, box):
    """Kräftigste (gesättigtste) Farbe im Bereich."""
    x0, y0, x1, y1 = box
    best = max(
        (im.getpixel((i, j)) for i in range(x0, x1) for j in range(y0, y1)),
        key=lambda c: max(c) - min(c),
    )
    return best


def cap_height(im, box, bg_lum_delta=60):
    """Höhe der Zeilen mit Schriftpixeln (deutlich heller als der Hintergrund) → Großbuchstabenhöhe."""
    x0, y0, x1, y1 = box
    bg = lum(im.getpixel((x0, y0)))
    rows = [
        j
        for j in range(y0, y1)
        if any(lum(im.getpixel((i, j))) - bg > bg_lum_delta for i in range(x0, x1))
    ]
    return (rows[-1] - rows[0] + 1) if rows else 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ed = load(EDITOR)
    tl = load(TL)

    surfaces = [
        ("App-Hintergrund (Fuge zwischen Karten)", tl, (1500, 99)),
        ("Kopfzeile / Fensterrahmen", ed, (640, 17)),
        ("Karte: Asset-Browser", ed, (512, 640)),
        ("Karte: Player (neben dem Bild)", ed, (1664, 512)),
        ("Karte: Inspector", ed, (2112, 442)),
        ("Timeline-Fläche (leer)", tl, (1500, 300)),
        ("Hauptspur-Band (leer, rechts vom Clip)", tl, (1500, 400)),
        ("Spurkopf-Spalte", tl, (60, 410)),
        ("Trennlinie Spurkopf / Spuren (1 px)", tl, (132, 250, 0)),
        ("Cover-Feld", tl, (140, 384)),
        ("Clip-Kopfzeile (Petrol)", tl, (850, 372)),
        ("Clip-Tonlinie, Grund (zwischen Balken)", tl, (700, 434, 0)),
        ("Auswahlrahmen (1 px)", tl, (700, 364, 0)),
        ("Segment-Track (inaktiv)", ed, (2176, 101)),
        ("Segment aktiv", ed, (1843, 102)),
        ("Zahlenfeld", ed, (2436, 196)),
        ("Suchfeld (Asset-Browser)", ed, (576, 101)),
    ]
    print("| Element | Farbe |\n|---|---|")
    for name, im, pos in surfaces:
        x, y, r = pos if len(pos) == 3 else (*pos, 1)
        print(f"| {name} | `{hexc(area_median(im, x, y, r=r))}` |")

    texts = [
        ("Abschnittstitel „Verwandeln“", ed, (1811, 147, 1875, 162)),
        ("Zeilen-Label „Größe“", ed, (1811, 182, 1845, 194)),
        ("Zeilen-Label „Position“", ed, (1811, 274, 1850, 288)),
        ("Wert „100%“ im Zahlenfeld", ed, (2440, 199, 2475, 212)),
        ("Lineal-Beschriftung", tl, (200, 137, 230, 148)),
        ("Clip-Name in Kopfzeile", tl, (186, 366, 260, 378)),
        ("Toolbar-Icon (Rückgängig)", tl, (124, 108, 146, 128)),
        ("Spurkopf-Icon (Schloss)", tl, (40, 393, 54, 407)),
        ("Panel-Titel „Player-Zeitleiste 01“", ed, (880, 50, 990, 64)),
        ("Inspector-Tab inaktiv „Audio“", ed, (1868, 50, 1906, 64)),
    ]
    print("\n| Text | Farbe |\n|---|---|")
    for name, im, box in texts:
        print(f"| {name} | `{hexc(text_color(im, box))}` |")

    accents = [
        ("Akzent: aktiver Inspector-Tab „Video“", ed, (1810, 50, 1845, 64)),
        ("Akzent: Schalter an", ed, (2505, 238, 2530, 250)),
        ("Akzent: Exportieren-Button", ed, (2355, 10, 2440, 24)),
        ("Akzent: Timecode aktuell", ed, (876, 998, 940, 1010)),
    ]
    print("\n| Akzent | Farbe |\n|---|---|")
    for name, im, box in accents:
        print(f"| {name} | `{hexc(accent_color(im, box))}` |")

    sizes = [
        ("Abschnittstitel „Verwandeln“ (V)", ed, (1811, 145, 1825, 165)),
        ("Zeilen-Label „Größe“ (G)", ed, (1811, 180, 1822, 198)),
        ("Panel-Titel „Player…“ (P)", ed, (880, 48, 890, 68)),
    ]
    print("\n| Text | Großbuchstabenhöhe | ≈ Schriftgröße (Inter, Cap 0,727 em) |\n|---|---|---|")
    for name, im, box in sizes:
        h = cap_height(im, box)
        print(f"| {name} | {h} px | {h / 0.727:.1f} px |")


if __name__ == "__main__":
    main()
