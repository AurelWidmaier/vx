# Plan „Motion Graphics v2“ (aus `vx_film/MOTION_GRAPHICS_SPEC.md`)

Quelle: Spezifikation des Nutzers (2026-10-25) aus dem Film „vx_studio_v2“, der die Grafiken noch außerhalb von
VX Studio (HyperFrames) bauen musste. Ziel: alles davon nativ in VX Studio – im Editor bearbeitbar und für Claude
über MCP-Werkzeuge erreichbar. Regel 7 gilt weiter: jede Bildwirkung EINMAL, Vorschau = Export, Golden-Tests.

## Schritte

- **MG1 Fehler aus dem Test.** `vx_analyze_media` scheitert, wenn kein Szenenwechsel vorkommt (ffmpeg bekommt kein
  Bild → Exit −22, nicht Sony-spezifisch); Hänger nach `vx_render_frames`; `core.mask` per `vx_add_effect`;
  Rhai „Expression exceeds maximum complexity“; fehlende Glyphen (→ › × €) in Motion/Text.
- **MG2 Rhai-Werkzeuge.** `measure(text, size, weight, font)` → Breite/Höhe (gleiches Layout wie der Renderer);
  Easing-Namen wie GSAP (`expo.out`, `power3.inOut`, `back.out(1.7)` …) in Skripten und Keyframes.
- **MG3 Clip-Stil.** Eckenradius, Rand, Schlagschatten für Video-/Bildclips (Effekt `core.style`, gerechnet im
  Zusammensetzen beider Renderer als abgerundetes Rechteck mit Rand + weichem Schatten außerhalb der Ebene).
- **MG4 Zoom auf Region + Redact.** Effekt `core.zoom` (Ausschnitt im Quellbild, keyframefähig, Kasten bleibt) und
  `core.redact` (weiches Unschärfe-Rechteck im Quellbild, zoomt mit). Werkzeuge `vx_zoom_region` (Formel 5.11 mit
  Clamp, optional Hervorhebungsrahmen), `vx_redact`.
- **MG5 Alpha-Medien.** PNG mit Alpha, WebM VP9 Alpha, ProRes 4444, QuickTime Animation: Erkennung beim Probe
  (Schema-Feld `alpha`), Export decodiert RGBA, Vorschau über Proxy „Farbe oben, Alpha unten“ (H.264, doppelte
  Höhe), Eingangs-Shader setzt beides zusammen.
- **MG6 Kamera + Projekt-Werkzeuge.** `vx_punch_in` (Muster, Ursprung 50 %/38 %), `vx_shake` (Wackler-Preset),
  Wortbindung `at: {mediaId, word, occurrence|after}` für Zeiten, `vx_open_project`, `vx_save_project`,
  `vx_export` (mit Fortschritt).
- **MG7 Soundeffekte.** Synthese in Rust (whoosh, whoosh_s, pop, click, ding, impact, riser – Rezepte Tabelle 6),
  als WAV in den Cache, Asset-Reiter Audio → „VX“, Werkzeug `vx_add_sfx` (Spitze der Bewegung auf den Zeitpunkt).
- **MG8 Bausteine als Vorlagen.** Motion-Vorlagen nach Abschnitt 5 (Großtext mit Marker, Riesen-Zahl,
  Verbindung, Preis-Sticker, durchgestrichene Pillen, Checkliste, Vergleich, Optionen, Kapitel-Marker, Label-Tab,
  LIVE-Badge, Chat-Blase mit Tippen, Schritt-Liste, großer Titel, Info-Chips, Abspann) mit Design-Tokens Abschnitt 3.
- **MG9 Stilregeln + Bildschirm-Karte.** Editing-Guide um Abschnitt 4/E ergänzen; Werkzeug `vx_screen_card`
  (Overlay mit Stil, Ein-/Ausflug, Hintergrund-Unschärfe der Hauptspur, die „wächst“).
- **MG10 Hintergrund-Unschärfe in Motion Graphics** (Glas-Karten, `backdrop-filter`): Skript meldet Flächen, die
  GPU weichzeichnet darunter, bevor die Ebene darüber kommt.
