# Inhalte (Vorlagen, Schriften, Sounds, Sticker): wo sie liegen

Stand 2026-10-21, mit dem Nutzer abgestimmt. Quellen und Lizenzen: siehe Abschnitt 3.

## 1. Grundsatz

- **In die App (exe)** kommt nur, was klein ist und zum Rechnen gehört – sonst sähe ein Export ohne
  Internet anders aus als die Vorschau: Animationen (`presets/animations/*.json`, KB), Übergänge und
  Effekte (WGSL in `effects/<id>/`, KB), Tempo-Vorlagen, mitgelieferte LUTs.
- **Große Inhalte** werden bei Bedarf geladen und lokal zwischengespeichert:
  `%LOCALAPPDATA%\dev.vx.editor\content\<art>\<id>@<version>\…`.
- Das **Projekt** speichert nur Kennung, Version und Hash eines Inhalts. Vor dem Export stellt VX
  sicher, dass alles lokal liegt (fehlt etwas und es gibt kein Netz → klare Meldung, kein stilles
  Ersetzen). Danach funktioniert alles offline.

## 2. Woher geladen wird

| Inhalt                                                   | Ort                                                                                                                            | Kosten / Grenzen                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Schriften (gesamte Fontsource-Datenbank, ~1700 Familien) | Katalog: `https://api.fontsource.org/v1/fonts`; Dateien: `https://cdn.jsdelivr.net/npm/@fontsource/<id>@<version>/files/…`     | kostenlos, kein eigenes Hosting                                                   |
| Sounds/SFX, Sticker, Lottie                              | eigenes GitHub-Repo `vx-content` mit `catalog.json`; ausgeliefert über `https://cdn.jsdelivr.net/gh/<user>/vx-content@<tag>/…` | kostenlos; Dateien ≤ 20 MB (jsDelivr), Repo ≤ einige GB; über Tags unveränderlich |

GitHub Pages wäre möglich, jsDelivr ist aber schneller (CDN) und über Versionen/Tags fest – eine
Datei ändert sich nie unter einem Projekt weg.

## 3. Quellen und Lizenzen (freigegeben)

- Übergänge: gl-transitions (MIT, je Datei prüfen) → WGSL. Kein FFmpeg-xfade-Exportweg (Regel 7).
- Bildeffekte: eigene Shader.
- Animationen: Animate.css (MIT) – umgerechnet, siehe `presets/animations/SOURCE.md`.
- Schriften: Fontsource / Google Fonts (OFL; Lizenz je Familie wird mit geladen).
- Emojis: Noto Emoji (OFL); Twemoji nur mit Namensnennung; OpenMoji (CC BY-SA) nicht.
- Sounds: Kenney.nl (CC0), Freesound nur CC0. Pixabay/Pexels nicht bündeln.
- Lottie: nur Dateien mit freier Lizenz, je Datei geprüft (optional, später).

Jedes Paket im Repo bzw. in `vx-content` hat neben den Dateien eine `SOURCE.md` (Quelle, URL,
Lizenz) und die Lizenzdatei.
