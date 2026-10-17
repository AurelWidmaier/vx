# UI-Messungen (Referenz → Design-Tokens)

Stand 2026-10-17. Erzeugt mit `scripts/ui-measure/measure.py` (Farben, Schriftgrößen) und
`scripts/ui-measure/profile.py` (Kanten entlang einer Linie → Höhen/Breiten).

**Maßstab:** Die Vollbild-Referenzen (2559×1439) und die Timeline-Ausschnitte stammen von einem Bildschirm
mit 100 % Windows-Skalierung (gleicher Rechner; unsere WebView meldet `devicePixelRatio = 1`).
Damit gilt **1 Bildpixel = 1 CSS-Pixel**. Bei 1920×1080 sind die Elemente gleich groß, es passt nur
weniger auf den Bildschirm. Es gibt also nichts umzurechnen: Die Maße unten gelten direkt.

## 1. Farben (automatisch gemessen)

| Element | Farbe |
|---|---|
| App-Hintergrund (Fuge zwischen Karten) | `#141414` |
| Kopfzeile / Fensterrahmen | `#141414` |
| Karte: Asset-Browser | `#262626` |
| Karte: Player (neben dem Bild) | `#262626` |
| Karte: Inspector | `#262626` |
| Timeline-Fläche (leer) | `#262626` |
| Hauptspur-Band (leer, rechts vom Clip) | `#2f2f2f` |
| Spurkopf-Spalte | `#2a2a2a` |
| Trennlinie Spurkopf / Spuren (1 px) | `#141414` |
| Cover-Feld | `#3b3b3b` |
| Clip-Kopfzeile (Petrol) | `#004d52` |
| Clip-Tonlinie, Grund (zwischen Balken) | `#004d52` |
| Auswahlrahmen (1 px) | `#ffffff` |
| Segment-Track (inaktiv) | `#1c1c1c` |
| Segment aktiv | `#3b3b3b` |
| Zahlenfeld | `#1c1c1c` |
| Suchfeld (Asset-Browser) | `#1c1c1c` |

| Text | Farbe |
|---|---|
| Abschnittstitel „Verwandeln“ | `#d5d5d5` |
| Zeilen-Label „Größe“ | `#cdcdcd` |
| Zeilen-Label „Position“ | `#c2c2c2` |
| Wert „100%“ im Zahlenfeld | `#d2d2d2` |
| Lineal-Beschriftung | `#6c6c6c` |
| Clip-Name in Kopfzeile | `#bbbbbb` |
| Toolbar-Icon (Rückgängig) | `#c0c0c0` |
| Spurkopf-Icon (Schloss) | `#fafafa` |
| Panel-Titel „Player-Zeitleiste 01“ | `#e8e8e8` |
| Inspector-Tab inaktiv „Audio“ | `#d9d9d9` |

| Akzent | Farbe |
|---|---|
| Akzent: aktiver Inspector-Tab „Video“ | `#00c1cd` |
| Akzent: Schalter an | `#00c1cd` |
| Akzent: Exportieren-Button | `#03cde7` |
| Akzent: Timecode aktuell | `#03b5bf` |

| Text | Großbuchstabenhöhe | ≈ Schriftgröße (Inter, Cap 0,727 em) |
|---|---|---|
| Abschnittstitel „Verwandeln“ (V) | 8 px | 11.0 px |
| Zeilen-Label „Größe“ (G) | 8 px | 11.0 px |
| Panel-Titel „Player…“ (P) | 9 px | 12.4 px |


Hinweis: Text ist unter Windows farbig kantengeglättet (ClearType), deshalb werden Textfarben als Grauwert der
hellsten Pixel angegeben. Schriftgröße = Großbuchstabenhöhe / 0,727 (Inter).

## 2. Maße (Profile, Pixel bei 100 %)

| Element | Referenz (gemessen) | Unsere App heute | Quelle |
|---|---|---|---|
| Fensterkopfzeile | 36 px, Farbe wie App-Grund `#141414` | 38 px | 174745, x=1280 |
| Fuge zwischen Karten | 6 px `#141414` | 6 px (Gap) | timeline2, y=97–102 |
| Karten-Eckenradius | ≈ 5–6 px | 6 px | timeline2, Ecke links oben |
| Timeline-Werkzeugleiste | 32 px, darunter 1 px Linie `#1e1e1e` | Titel 32 px + Leiste 36 px | timeline2, x=600 |
| Lineal | ≈ 18 px (Beschriftung + Ticks), kein eigenes Band | 24 px Band, Monospace | timeline2 |
| Lineal-Ticks / -Text | Ticks `#6c6c6c`/`#585858`, Text ≈ 10 px grau | 11 px Monospace | timeline2, y=143 |
| Spurkopf-Spalte | 123 px breit (+ 1 px Linie `#141414`), Grund `#2a2a2a` | 150 px | timeline2, y=400 |
| Spurkopf-Icons | 12–14 px, sehr hell (`#e8e8e8`–`#fafafa`), Abstand ≈ 24 px | 16 px Buttons | timeline2 |
| Cover-Feld | 38 px breit, `#3b3b3b`, Radius ≈ 4 px, mit Stift-Icon und „Cover“ | – | timeline2 |
| Abstand Cover → erster Clip | 8 px | – | timeline2 |
| Hauptspur-Zeile | **76 px**, Band `#2f2f2f` (heller als Fläche `#262626`) | 64 px Video + 72 px Audio getrennt | timeline1/2, 174745 |
| Clip gesamt | **74 px** (1 px Rand oben/unten bei Auswahl) | 58 px + 66 px | timeline1 x=600, timeline2 x=700 |
| Clip-Kopfzeile | **17 px**, `#004d52`; Name-/Dauer-Chips `#1a5f64`, 14 px hoch, Text ≈ 11 px | 16 px Label auf Bild | timeline2, x=200 |
| Thumbnail-Streifen | **40 px**, Frames im Seitenverhältnis, nahtlos | ganze Clip-Höhe, Posterbild wiederholt | timeline2 |
| Tonlinie im Clip | **15 px**, Grund `#004d52`, Balken türkis | eigene 72-px-Spur | timeline2 |
| Auswahlrahmen | **1 px Weiß** `#ffffff`, kein Glow, kaum Radius | 2 px Orange | timeline2, y=364/437 |
| Fuge zwischen Clips | 1–2 px Spurfarbe | 0 | timeline2 |
| Abspielkopf-Linie | ≈ 1 px hellgrau (`#939393` Kern, kantengeglättet) | 1 px `#f2f2f4` | timeline2, y=300 |
| Abspielkopf-Kopf | 11 × 14 px, **hohle** weiße Kontur, oben im Lineal | – | timeline2, y=128–150 |
| Freiraum | Lineal läuft weit über den Clip (≥ 2:30 bei 1:06 Inhalt); Hauptspur unten, darüber leere Fläche | Clip füllt, Spuren oben | timeline2 |
| Inspector: Zahlenfeld | **22 px** hoch, `#1c1c1c`, Radius ≈ 4 px | 28 px | 174745, x=2440 |
| Inspector: Segment-Control | Track `#1c1c1c`, aktiv `#3b3b3b`, ≈ 24 px hoch | `#141416`/`#2a2a2f`, 28 px | 174745 |
| Inspector: Titel/Labels | 11 px; Abschnittstitel 11 px mittel | 12 px | 174745 |
| Panel-Titel | 12 px (z. B. „Player-Zeitleiste 01“) | 12 px fett | 174745 |
| Inspector-Tabs | Text 12 px, aktiv = Akzent, **ohne** Unterstrich | Unterstrich + Akzent | 174745 |
| Asset-Kategorien | Kategorie-Leiste ≈ 41 px (y 36–77), Icon 16 px + Label ≈ 10 px | ≈ 48 px | 174745 |

## 3. Abgeleitete Startwerte für die Tokens

Siehe `tokens-draft.css` (Entwurf, noch nicht eingebunden). Grundsätze:
- Graustufen: App `#141414` · Karte `#262626` · Timeline-Hauptspur-Band `#2f2f2f` · Spurkopf `#2a2a2a` ·
  Eingabe/Segment-Track `#1c1c1c` · aktives Segment/Cover `#3b3b3b` · Linie `#ffffff0f`.
- Text: primär `#e6e6e6`, sekundär `#9a9a9a`, tertiär/deaktiviert `#5c5c5c`, Lineal `#7a7a7a`.
- Clip Video: Kopf/Ton-Grund Petrol-dunkel, Chips eine Stufe heller. Eigene Werte (nicht 1:1 übernommen).
- Akzent: **eine** Farbe, siehe Rückfrage im Plan (Variante A Türkis / B Blau).
