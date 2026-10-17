# UI-Notizen aus den Referenz-Screenshots

Nur Aufbau und Bedienlogik. Eigenes Design, eigene Icons und eigene Texte.

## Startseite (Projektübersicht)
- Großer Button „Neues Projekt“ ganz oben.
- Darunter ein Raster mit den letzten Projekten: Vorschaubild, Name, Größe | Dauer.
- Suche, Ansichtsumschalter, Papierkorb.
- Phase 1: nur „Neues Projekt“ und die Liste der letzten Projekte. KI-Kacheln usw. kommen später.

## Editor-Layout (4 Bereiche + Kopfzeile)
- **Kopfzeile:** Menü, Autosave-Status („gespeichert 17:47“), Projektname mittig, Layout-Umschalter und **Export-Button** (Akzentfarbe) rechts.
- **Oben links: Asset-Browser** mit
  - oben einer Kategorie-Leiste mit Icon + Label: Medien, Audio, Text, Sticker, Effekte, Übergänge, Untertitel, Filter, Anpassung, Vorlagen,
  - links einer schmalen Unternavigation (z. B. Importieren / Medien),
  - und einem Inhaltsbereich (Raster mit Thumbnails, Dauer-Badge, „hinzugefügt“-Badge, Suche, Sortierung, Ansicht).
  - Leerzustand: große Import-Fläche „Dateien hierher ziehen“.
  → Unsere Panel-Registry: „Asset-Browser“ mit registrierbaren Kategorien (Effekte/Filter/Übergänge aus `effects/`-Manifesten).
- **Oben Mitte: Player.** Titelzeile, Bild auf Sequenzformat eingepasst (9:16 mit Rand), unten Timecode `aktuell | gesamt`, Play, rechts Qualität (Voll/Proxy), Zoom/Einpassen, **Seitenverhältnis**, Vollbild.
- **Oben rechts: Inspector**, kontextabhängig:
  - Nichts ausgewählt → Projekteinstellungen (Name, Pfad, Proxy an/aus, Seitenverhältnis, Auflösung, Bildrate) mit „Ändern“.
  - Clip ausgewählt → Tabs je nach Clip-Typ: Video | Audio | Geschwindigkeit | Animation | Anpassen.
  - Text-Clip → Text | Animation …
  - Jeder Tab hat Unter-Tabs als Segment-Control (z. B. Einfach | HSL | Kurven | Farbrad | Maske).
  - Abschnitte einklappbar, mit **Checkbox an/aus**, **Zurücksetzen** und **Keyframe-Raute** (◇ mit ‹ › für vorheriges/nächstes Keyframe).
  - Jede Zeile: Label, Slider, Zahlenfeld mit Pfeilen, Keyframe-Raute.
  - Fußleiste: „Als Voreinstellung speichern“, „Auf alle anwenden“.
- **Unten: Timeline** über die ganze Breite.
  - Werkzeugleiste: Auswahlwerkzeug, Undo/Redo, Teilen, links/rechts trimmen, Löschen, Marker, Zuschneiden …; rechts Magnet/Einrasten/Verknüpfen-Schalter, Vorschau-Achse, Zoom-Slider.
  - Spurkopf links: Typ-Icon, Sperren, Sichtbar, Stumm, Mehr. Hauptspur mit „Cover“-Feld (Titelbild).
  - Clips: Name + Dauer oben, Thumbnail-Streifen, Speed-Badge („1.00x ▸“), Auswahl mit Akzentrahmen.
  - Text-Clips als farbiger Balken auf eigener Spur über dem Video.
  - Leerzustand: „Elemente hierher ziehen“.

## Wichtige Inspector-Inhalte (für später, Modell muss passen)
- **Verwandeln:** Größe %, einheitliche Skalierung, Position X/Y, Drehung, Ausrichtungsknöpfe. → `core.transform`
- **Mischung:** Deckkraft %, (später Blend-Mode). → `core.opacity`
- **Audio:** Lautstärke dB, Einblenden s, Ausblenden s. → `core.volume` + Fade-Parameter
- **Geschwindigkeit:** Standard (Faktor + Dauer, Tonhöhe beibehalten) | Kurve (Presets + eigene Kurve, 0,1x–10x, log. Achse). → `timeMap` constant/curve
- **Anpassen:** Temperatur, Farbton, Sättigung, Belichtung, Kontrast, Hervorheben, Schatten, Lichter, Tiefen, Leuchtkraft, Schärfen, Klarheit, Körnung, Verblassen, Vignette; LUT; HSL je Farbbereich; Kurven; Farbrad.
- **Text:** Inhalt, Schrift, Größe, B/U/I, Groß/Klein, Farbe, Zeichen-/Zeilenabstand, Ausrichtung, Stil-Presets, Rahmen, Hintergrund, Leuchten, Schatten, Kurve.

## Look
- Sehr dunkles Grau (#1e–#26), Panels leicht heller, abgerundete Ecken, 1 px Trennfugen.
- Eine kräftige Akzentfarbe für Aktiv/Auswahl/Primärbutton (wir wählen eine eigene, nicht Türkis).
- Kleine Schrift (12–13 px), dichte Inspector-Zeilen.

## Tonlinie (Vorlage: tonlinie.png, tonlinie2.png, tonlinie2zoomed.png)

- Schmale Einzelbalken von unten (keine gespiegelte Kurve), türkis auf dunklem Petrol.
- Nur die Spitzen lauter Stellen orange, Übersteuerung rot.
- Bei Video mit Ton erscheint die Tonlinie in CapCut unter den Thumbnails im Videoclip; bei uns liegt der
  verknüpfte Ton auf der Audiospur.
