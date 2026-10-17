# VX – Plan Phase 2: Bedienung, Shortcuts, Eigenschaften, Farbe, Masken

Stand: 2026-10-17 · Status: **freigegeben 2026-10-17** · Grundlage: Nutzerauftrag + 18 Referenzbilder
(`docs/ui-reference/features/*`, `docs/ui-reference/shortcuts and funtions/*`).

Regeln aus dem Auftrag: nur Aufbau und Bedienlogik nachbauen, eigenes Design, keine Logos/Namen/Icons/Texte
der Vorlage, keine „Pro“-Rauten (bei uns ist alles frei). Die Audio-Wellenform bleibt unverändert.

---

## 1. Gelesene Referenzbilder (Kurzbefund)

| Bild                    | Inhalt                       | Für uns wichtig                                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| features/095441         | Timeline-Toolbar + 1 Clip    | Reihenfolge der Werkzeuge; rechts 4 Schalter (Magnet, Verbindung, Einrasten, Vorschauachse mit Dropdown), Zoom −/Schieber/+, „an Fenster anpassen“; Spurkopf: Typ-Symbol, Schloss, Auge, Lautsprecher, „…“; **Cover**-Kachel vor dem Clip; Clip-Kopfzeile „Name 00:00:22:06“            |
| features/095448         | Werkzeug-Dropdown            | Auswählen A, Teilen B, Alle Bilder links `[`, rechts `]`                                                                                                                                                                                                                                |
| features/095523         | Video → Einfach → Verwandeln | Größe (Slider + % + Pfeile), Einheitliche Skalierung (Schalter), Position X/Y, Drehen (Grad + Drehrad), Ausrichten-Leiste (6 + 2 deaktiviert), Abschnitts-Reset + Keyframe-Raute mit ‹ ›                                                                                                |
| features/095531         | Audio → Einfach              | Abschnitt mit Häkchen (an/aus), Lautstärke dB, Ein-/Ausblenden s, „Lautstärke anpassen“ + Beschreibung                                                                                                                                                                                  |
| features/095536         | Geschw. → Standard           | Slider mit 5 Rastpunkten, Wert „1.00x“, Dauer alt → neu, Audio-Tonlage-Schalter, Glatte Zeitlupe (deaktiviert)                                                                                                                                                                          |
| features/095540         | Geschw. → Kurve              | 8 Kacheln: Keine, Benutzerdefiniert, Montage, Held, Kugel, Sprungschnitt, Blitz rein, Blitz raus                                                                                                                                                                                        |
| features/095601/095604  | Anpassen → Einfach           | Temperatur/Farbton/Sättigung mit Farbverlauf-Spur; Gruppe „Helle“ (7), „Effekte“ (5); „Als Voreinstellung speichern“                                                                                                                                                                    |
| features/095608         | Anpassen → HSL               | Pipette + 8 Farbkreise, Farbton/Sättigung/Helligkeit mit Verlaufsspuren                                                                                                                                                                                                                 |
| features/095611         | Anpassen → Kurven            | „Alle“ (Häkchen, Reset), Leuchtkraft + Pipette + Reset, großes Kurvenfeld 4×4-Raster, darunter Rot (R) …                                                                                                                                                                                |
| features/095614         | Anpassen → Farbrad           | Dropdown „Primär“, Intensität, Räder Schatten / Mittelgrau / Farbton / Offset mit R/G/B-Feldern und Helligkeitsbogen                                                                                                                                                                    |
| features/095619         | Anpassen → Maske             | Chip „Maske1 Rechteck“ + „+“, 7 Formen, Maskeneinstellungen (Invertieren-Symbol, Reset, Raute), Position, Drehung, Größe B/H (Kettenglied), Weiche Kante, Abgerundete Ecken, Spurmaske: Richtung „Beide“, Button „Spur“                                                                 |
| features/095627         | Gesamtfenster                | Titelzeile: Menü, „Automatisch gespeichert: 09:56:21“, Projektname mittig, Layout-Schalter, Teilen, Exportieren; Asset-Leiste mit 11 Tabs; Anpassung-Tab links: „Anpassung hi…“, „Deine“, „LUT“, Kachel „Individuelle Anpassung“; Player „Player-Zeitleiste 01“ + Menü; rechts „Projekt | Einzelheiten“, Intelligente Vorschläge, Globale Bearbeitungen (6); **Anpassungsspur** über der Hauptspur (Spurkopf: Regler-Symbol, Schloss, Auge) |
| shortcuts/095717–095736 | Kurzbefehle-Dialog           | Tabs, Dropdown „Abkürzung 1“, zweispaltige Liste, Tasten-Badges, Zurücksetzen / Speichern (deaktiviert bis Änderung) / Abbrechen                                                                                                                                                        |

### Abweichungen zwischen Bildern und Zusammenfassung (bereits berücksichtigt)

- Einfach-Tab: „Zurücksetzen Ctrl+Shift+Z“ in der Vorlage ist **Wiederherstellen (Redo)** (Übersetzungsfehler der Vorlage). Wir übernehmen Redo = Ctrl+Shift+Z **und** Ctrl+Y (heute schon belegt).
- „Mehrere Rahmen nach vorn = Shift+←“ / „zurück = Shift+→“ ist in der Vorlage vertauscht beschriftet. Wir belegen sinnrichtig: Shift+← = zurück, Shift+→ = vor (siehe Rückfrage 3).
- „Kopie“/„Schnitt“ = Kopieren/Ausschneiden; „Attribute der Kopie“ = Attribute kopieren.
- Player: „Player-Ausrichtung abbrechen = Strg gedrückt halten“ ist ein **Halte-Modifier** (Einrasten an Hilfslinien beim Ziehen im Player aussetzen), keine Taste.
- „Schlüsselbild zur Schlüsselbildleiste hinzufügen = Shift + Mausklick“ ist eine **Klick-Geste**.

## 2. Rückfragen (bitte beantworten, max. 5)

1. **Akzentfarbe:** Freigegeben ist bisher ein eigenes **Orange** („bewusst nicht Türkis“, CLAUDE.md). Im neuen Auftrag steht „Türkis/Cyan wie bisher“. Was gilt? _Vorschlag:_ Orange bleibt Akzent (Auswahl, aktive Schalter, Primär-Buttons), Türkis bleibt nur Farbe für Audio/Wellenform.
2. **Deutsche Tastatur und Sonderzeichen** (`[ ] ~ ;`): Auf QWERTZ liegen `[ ]` auf AltGr+8/9, `~` auf AltGr++ und `;` auf Shift+,. Sollen die Kürzel **das Zeichen** meinen (AltGr+8 drücken) oder **die Taste an der US-Position** (Ü, +, ^, Ö)? _Vorschlag:_ das Zeichen. Der Badge zeigt dann, was man wirklich tippt, und jede Belegung ist änderbar.
3. **Shift+← / Shift+→:** Wie viele Bilder? Heute springt VX 1 s. _Vorschlag:_ 10 Bilder (wie Resolve), in den Einstellungen änderbar.
4. **Bedeutungen bestätigen:**
   - **Vorschauachse (S):** Die Vorschau folgt der Maus über der Timeline (Skimming).
   - **Zurück zum Bearbeiten (Ctrl+Alt+Q):** Aus Vollbild bzw. Startseite zurück in den Editor.
   - **Audio extrahieren:** Der Ton wird vom Video gelöst und auf eine eigene Spur gelegt. „Wiederherstellen“ verknüpft wieder.
5. **Tab = „Elementleiste wechseln“** kollidiert mit der Tastaturbedienung (Tab = nächstes Bedienelement). _Vorschlag:_ Tab löst die Aktion nur aus, wenn der Fokus auf Timeline oder Player liegt. In Panels, Feldern und Dialogen bleibt Tab Fokuswechsel.

**Antworten (2026-10-17):** Alle Vorschläge angenommen: Orange bleibt Akzent (Türkis nur Audio); Kürzel meinen das
Zeichen; Shift+←/→ = 10 Bilder, änderbar; Bedeutungen in 4 inkl. J, Ctrl+Alt+S bestätigt; Tab nur bei Fokus auf
Timeline/Player. Inter darf installiert werden. **Bei Effekten, Übergängen, LUTs u. ä. vorher mit dem Nutzer nach
guten Quellen schauen** – er kann Material bereitstellen.

---

## 3. Änderungen an der vorgeschlagenen Reihenfolge (Begründung)

| Nutzervorschlag                | Plan                                                                                                                   | Grund                                                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1 Design/Bausteine             | **M1** unverändert                                                                                                     | Alles Folgende entsteht gleich im richtigen Look.                                                              |
| 2 Command-Registry + Shortcuts | **M2** unverändert                                                                                                     | Alle Funktionen hängen daran.                                                                                  |
| 3 Timeline-Grundfunktionen     | **M3** ohne Spiegeln/Drehen/Zuschneiden/Attribute                                                                      | Diese vier sind **Parameter**, sie brauchen die Parameter-Infrastruktur aus M4.                                |
| 4 Eigenschaften Video/Audio    | **M4** = Parameter-/Keyframe-System + Video/Audio + Spiegeln/Drehen/Zuschneiden + Attribute + Keyframe-Leiste + Easing | Ein generischer Parameter-Editor (aus Effekt-Manifesten) dient später auch Farbe und Masken.                   |
| 5 Geschwindigkeit              | **M5** + Einfrieren + Umkehren                                                                                         | Alle drei ändern die Zeitabbildung Clip → Quelle (`TimeMap`) und betreffen Ton und Vorschau-Decoder gemeinsam. |
| 6 Anpassen                     | **M6** beginnt mit der **gemeinsamen Effekt-Laufzeit** (WGSL in Vorschau **und** Export) + Golden-Tests                | Ohne sie liefen Vorschau und Export auseinander. Das erledigt auch den offenen Golden-Test aus Phase 1.        |
| 7 Masken                       | **M7**                                                                                                                 | Braucht die Effekt-Laufzeit (Maske = Alpha bzw. Effekt-Begrenzung).                                            |
| 8 Rest                         | **M8** + Animationen (Ein/Aus/Kombi)                                                                                   | Animationen sind Keyframe-Vorlagen, also erst nach M4 sinnvoll.                                                |
| 9 KI                           | **M9** (Phase 3/4)                                                                                                     | Unverändert. Datenmodell und UI-Plätze werden vorher angelegt.                                                 |

---

## 4. Feature-Matrix

Aufwand: K = ≤ 1 Tag, M = 2–4 Tage, G = ≥ 1 Woche. Risiko: niedrig / mittel / hoch.

### M1 – Design-System

| Feature                                                                                                                                                                                                                              | Aufwand | Abhängigkeiten                                          | Risiko                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------- | ---------------------- |
| Design-Tokens neu (Flächen, Text, Status, Abstände, Radien, Rahmen, Schatten, Bewegung, Typo)                                                                                                                                        | K       | –                                                       | niedrig                |
| Schrift Inter (lokal gebündelt, OFL) + tabellarische Ziffern                                                                                                                                                                         | K       | npm-Paket `@fontsource-variable/inter` (Freigabe nötig) | niedrig                |
| Bausteine: Button, IconButton+Tooltip(+Taste), KeyBadge, Switch, Checkbox, Slider, NumberField (Ziehen/Pfeile/Doppelklick-Reset), Select, SegmentedTabs, Tabs, Section, PropertyRow, Chip, Tile, ResetButton, KeyframeButton (Optik) | M       | Tokens                                                  | niedrig                |
| Menü/Kontextmenü, Dialog, Toasts, Skeleton, Fortschritt, Leerzustände                                                                                                                                                                | M       | Bausteine                                               | niedrig                |
| Style-Guide-Seite (nur Dev)                                                                                                                                                                                                          | K       | Bausteine                                               | niedrig                |
| Splitter mit Speicherung, Ein-/Ausklappen, Layout zurücksetzen, 1366×768 … 4K                                                                                                                                                        | M       | –                                                       | mittel (Mindestgrößen) |
| Scrollbars, Auswahlfarbe, Fokusrahmen, reduzierte Bewegung                                                                                                                                                                           | K       | Tokens                                                  | niedrig                |

### M2 – Commands und Shortcuts

| Feature                                                                                                                  | Aufwand | Abhängigkeiten     | Risiko                                       |
| ------------------------------------------------------------------------------------------------------------------------ | ------- | ------------------ | -------------------------------------------- |
| Command-Registry (ID, Titel, Kategorie, Kontext, enabled/checked, Handler)                                               | M       | –                  | niedrig                                      |
| Keymap-Engine: Normalisierung, Kontexte, Textfeld-Schutz, Wheel-/Klick-/Halte-Gesten, preventDefault                     | M       | Registry           | **mittel** (WebView-/Windows-Tasten, QWERTZ) |
| Shortcut-Profile (Standard + eigene), JSON in App-Konfiguration, Schema-Version, Migration, Import/Export                | M       | Engine             | niedrig                                      |
| Kurzbefehle-Dialog (Tabs, Suche, Aufnahme, Konflikt Tauschen/Überschreiben, Reset pro Aktion/alles, Speichern/Abbrechen) | M       | Bausteine, Profile | niedrig                                      |
| Bestehende Aktionen umstellen (Datei, Undo, Teilen, Löschen, Transport, Zoom, Export, Import)                            | K       | Registry           | niedrig                                      |
| Tooltips/Menüs zeigen aktuelle Taste                                                                                     | K       | Registry           | niedrig                                      |

### M3 – Timeline-Grundfunktionen

| Feature                                                                                               | Aufwand | Abhängigkeiten         | Risiko                         |
| ----------------------------------------------------------------------------------------------------- | ------- | ---------------------- | ------------------------------ |
| Toolbar neu nach Vorlage (eigene Icons/Texte) inkl. Zoom-Schieber, Fit                                | K       | M1, M2                 | niedrig                        |
| Werkzeuge Auswählen (A) / Teilen (B, Klick = Schnitt an Mausposition)                                 | M       | M2                     | niedrig                        |
| Alle Clips links/rechts vom Kopf auswählen `[` `]`                                                    | K       | –                      | niedrig                        |
| Alle trennen (Ctrl+Shift+B), Links/Rechts löschen (Q/W, rippelnd)                                     | K       | Clip-Befehle vorhanden | niedrig                        |
| Schalter: Hauptspurmagnet (P), Einrasten (N), Verknüpfen (~), Vorschauachse/Skimming (S) (bestätigt)  | M       | M2                     | mittel (Skimming-Tempo)        |
| Marker: hinzufügen (M), neue Farbe (Alt+M), nächster/vorheriger, Marker-Liste, Bearbeiten             | M       | Schema v2              | niedrig                        |
| Zoom: Ctrl+/−, Ctrl+Wheel, Alt+Wheel horizontal, Fit (Shift+Z)                                        | K       | –                      | niedrig                        |
| Bild vor/zurück, mehrere Bilder (Shift+←/→) (bestätigt)                                               | K       | –                      | niedrig                        |
| Clip aktivieren/deaktivieren (V) inkl. Vorschau/Export                                                | K       | `enabled` existiert    | niedrig                        |
| Audio extrahieren/wiederherstellen (Ctrl+Shift+S) (bestätigt)                                         | K       | linkGroup              | niedrig                        |
| Kopieren/Ausschneiden/Einfügen von Clips (am Kopf, gleiche/neue Spur)                                 | M       | App-Zwischenablage     | mittel (Verknüpfungen, Magnet) |
| Spurkopf: Sichtbar/Sperren/Stumm wirksam + „…“-Menü (Spur hinzufügen/löschen/umbenennen)              | M       | Befehle                | niedrig                        |
| Kontextmenüs Clip/Spur/Timeline                                                                       | K       | M1 Menü                | niedrig                        |
| Optik: Hover-Trimmgriffe, Snap-Hilfslinie, Zeit-Tooltip beim Ziehen/Trimmen, Clip-Kopfzeile mit Dauer | M       | M1                     | niedrig                        |

### M4 – Parameter, Keyframes, Video/Audio

| Feature                                                                                                                                                                                               | Aufwand | Abhängigkeiten                                     | Risiko             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------- | ------------------ |
| Effekt-Manifeste `effects/core.*` laden (TS + Rust), Parameter-Schema (Typ, Default, Min/Max, Einheit, Labels)                                                                                        | M       | –                                                  | niedrig            |
| Generischer Parameter-Editor (Manifest → Slider/Zahl/Schalter/Raute/Reset)                                                                                                                            | M       | M1, Manifeste                                      | niedrig            |
| Keyframe-Befehle: setzen/entfernen am Kopf, springen ‹ ›, Easing (Linear, Ein, Aus, Ein+Aus, später Bezier)                                                                                           | M       | vx-core Keyframes vorhanden                        | niedrig            |
| Schlüsselbildleiste in der Timeline (Alt+K), Shift+Klick, Shift+Alt+K, Ziehen der Keyframes                                                                                                           | M       | Keyframe-Befehle                                   | mittel (Bedienung) |
| Video → Einfach: Größe (einheitlich / X+Y getrennt), Position, Drehen (Rad), Ausrichten-Leiste                                                                                                        | M       | Editor                                             | niedrig            |
| Spiegeln (H/V), Drehen 90°, Zuschneiden (Bildausschnitt mit Rahmen im Player), Clip zuschneiden (Länge)                                                                                               | M       | Geometrie in vx-core erweitern (Vorschau = Export) | mittel             |
| Player-Interaktion: Ziehen/Skalieren/Drehen im Bild, Hilfslinien, Lineale (Ctrl+Alt+R), Führungslinien (Ctrl+;), Ctrl halten = nicht einrasten, Player-Zoom (Alt+Shift+/−/Z), Vollbild (Ctrl+Shift+F) | G       | Transform                                          | mittel             |
| Audio → Einfach: Lautstärke dB (Keyframes), Ein-/Ausblenden (Vorschau + Export)                                                                                                                       | M       | core.volume                                        | niedrig            |
| Attribute kopieren/einfügen (Auswahl-Dialog: Transform, Farbe, Effekte, Keyframes, Geschwindigkeit, Lautstärke)                                                                                       | M       | Parameter                                          | niedrig            |
| Inspector-Gerüst mit Tabs Video / Audio / Geschwindigkeit / Animation / Anpassen / KI (Platzhalter)                                                                                                   | K       | M1                                                 | niedrig            |

### M5 – Zeit: Geschwindigkeit, Kurve, Einfrieren, Umkehren

| Feature                                                                                             | Aufwand | Abhängigkeiten            | Risiko                       |
| --------------------------------------------------------------------------------------------------- | ------- | ------------------------- | ---------------------------- |
| Geschwindigkeit Standard 0,1×–100× (Rastpunkte, gekoppeltes Dauer-Feld), Magnet passt Folgeclips an | M       | TimeMap                   | niedrig                      |
| Tonhöhe behalten/ändern (Time-Stretch) in Vorschau und Export                                       | G       | Audio-Renderjob           | **hoch** (Qualität, Latenz)  |
| Speed-Kurve: Datenmodell, Dauer = Integral, Quellzeit-Abbildung in vx-core (Tests)                  | M       | vx-core                   | mittel                       |
| Kurven-Vorlagen (8) + Kurveneditor (Punkte, Bezier-Griffe; Baustein auch für Farbkurven)            | G       | M1                        | mittel                       |
| Ton folgt der Kurve (gerenderte Clip-Audiodatei als Job, Vorschau nutzt sie)                        | G       | Time-Stretch              | **hoch**                     |
| Einfrieren: Standbild am Kopf (Clip wird geteilt, Mitte = eingefrorenes Bild, Standard 3 s)         | K       | TimeMap `freeze`          | niedrig                      |
| Umkehren: rückwärts (Vorschau über rückwärts-taugliches Intra-Proxy, Export segmentweise)           | G       | Proxy-Job                 | **hoch** (Decoder, Speicher) |
| Glatte Zeitlupe (Frame-Interpolation)                                                               | –       | Phase 3 (KI/optical flow) | –                            |

### M6 – Farbe (Anpassen)

| Feature                                                                                                                                                               | Aufwand | Abhängigkeiten                              | Risiko                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------- | ---------------------------------- |
| **Gemeinsame Effekt-Laufzeit**: WGSL aus `effects/` in Vorschau (WebGPU) und Export (wgpu), Effekt-Kette pro Ebene, Arbeitsfarbraum linear Rec.709 in float16         | G       | Manifeste                                   | **hoch** (Gleichheit, Performance) |
| Golden-Tests Vorschau ↔ Export (Pixelvergleich mit Toleranz)                                                                                                          | M       | Laufzeit                                    | mittel                             |
| Einfach: Temperatur, Farbton, Sättigung, Belichtung, Kontrast, Hervorheben, Schatten, Lichter, Tiefen, Leuchtkraft, Schärfen, Klarheit, Körnung, Verblassen, Vignette | G       | Laufzeit                                    | mittel                             |
| HSL (8 Bereiche × Farbton/Sättigung/Helligkeit, Pipette)                                                                                                              | M       | Laufzeit, Pipette im Player                 | mittel                             |
| Kurven (Leuchtkraft, R, G, B; Pipetten Schwarz/Weiß/Grau)                                                                                                             | M       | Kurveneditor (M5)                           | niedrig                            |
| Farbräder Schatten/Mittelgrau/Lichter/Offset + Intensität                                                                                                             | M       | Farbrad-Baustein                            | niedrig                            |
| Alles als **ein kombinierter Shader** (Reihenfolge fest: Eingangs-Transform → Belichtung/Weißabgleich → Räder → Kurven → HSL → Kreativ → Ausgabe)                     | M       | obige                                       | mittel                             |
| Presets „Als Voreinstellung speichern“, Bereich „Deine“ im Asset-Tab Anpassung                                                                                        | M       | App-Konfiguration                           | niedrig                            |
| LUT (.cube 1D/3D importieren, Intensität, Bibliothek)                                                                                                                 | M       | 3D-Textur                                   | mittel (große LUTs)                |
| Anpassungsclip / Anpassungsspur (wirkt auf alles darunter)                                                                                                            | M       | Laufzeit (Zwischenbild der Ebenen darunter) | mittel                             |
| Scopes (Waveform/Vektorskop)                                                                                                                                          | –       | später (Profi-Option, nicht in der Vorlage) | –                                  |

### M7 – Masken

| Feature                                                                                        | Aufwand | Abhängigkeiten                | Risiko                        |
| ---------------------------------------------------------------------------------------------- | ------- | ----------------------------- | ----------------------------- |
| Datenmodell Masken (Clip-Masken + Effekt-Masken), Formen Teilen, Filmstreifen, Kreis, Rechteck | M       | Laufzeit                      | niedrig                       |
| Weiche Kante, abgerundete Ecken, Invertieren, Keyframes, mehrere Masken (Kombination)          | M       | obige                         | mittel                        |
| Interaktive Griffe im Player                                                                   | M       | Player-Interaktion (M4)       | mittel                        |
| Stift (Bezier-Pfad), Pinsel (Striche → Raster-Maske), Text-Maske                               | G       | Text-Rendering (Phase 2 Text) | **hoch** (Text, Pinsel-Daten) |
| Spurmaske: Datenmodell + UI (Richtung, „Spur“-Button deaktiviert mit Hinweis)                  | K       | –                             | niedrig                       |
| Tracking selbst                                                                                | –       | Phase 4                       | hoch                          |

### M8 – Rest

| Feature                                                                                          | Aufwand | Abhängigkeiten                     | Risiko  |
| ------------------------------------------------------------------------------------------------ | ------- | ---------------------------------- | ------- |
| Cover: Bild aus Video oder Datei, im Export als Titelbild eingebettet, in der Projektliste       | M       | Export                             | niedrig |
| Lautstärke anpassen / vereinheitlichen (EBU R128-Analyse, Zielwert, z. B. −14 LUFS)              | M       | ffmpeg `ebur128`                   | niedrig |
| Animationen Ein/Aus/Kombi (Vorlagen = Keyframe-Sätze, Dauer)                                     | M       | M4                                 | niedrig |
| Asset-Leiste mit allen Tabs (Platzhalter: Sticker, Untertitel, Vorlagen, Avatar …)               | K       | M1                                 | niedrig |
| Rechtes Panel „Projekt / Einzelheiten“, Globale Bearbeitungen als Platzhalter (Lautstärke aktiv) | K       | M1                                 | niedrig |
| Titelzeile: „Automatisch gespeichert hh:mm:ss“, Teilen (Platzhalter), Standbild exportieren      | K       | Autosave                           | niedrig |
| Text-Clips (inkl. Alt = Größe von der Mitte)                                                     | G       | eigener Meilenstein Phase 2 „Text“ | mittel  |

### M9 – KI (Phase 3/4, nur vorbereitet)

Hintergrund entfernen, Retuschieren, Glatte Zeitlupe, Stimmänderung, Stimme isolieren, Untertitel generieren
(Whisper), Intelligente Vorschläge, Farben verbessern/vereinheitlichen, Video klarer, Maskentracking.
Jetzt nur: Tabs/Buttons deaktiviert mit Hinweis „kommt später“, Datenfelder im Modell.

---

## 5. Datenmodell-Update (Schema 1 → 2, mit Migration)

Grundsatz: Alles, was einstellbar ist, bleibt `Param` (keyframefähig). Neue Funktionen sind Effekt-Module
(`effects/<id>/manifest.json` + `.wgsl`). Typen entstehen in Rust (vx-core) und werden per ts-rs generiert;
unten als TypeScript zur Lesbarkeit.

```ts
// ---------- Keyframes / Easing ----------
type Interpolation = "hold" | "linear" | "bezier"; // besteht schon
interface Keyframe<T> {
  t: Flicks;
  v: T;
  interp: Interpolation;
  ease?: [number, number, number, number];
}
// Easing-Vorlagen = feste Bezier-Werte (UI-Begriffe → Daten):
//   Linear            → interp "linear"
//   Sanfter Einstieg  → bezier [0.42, 0, 1, 1]
//   Sanfter Ausstieg  → bezier [0, 0, 0.58, 1]
//   Sanfter Ein+Aus   → bezier [0.42, 0, 0.58, 1]
//   Halten            → interp "hold"

// ParamValue: neu `number[]` für Punktlisten (Kurven, Pfade). Nicht keyframefähig per Manifest.
type ParamValue =
  number | boolean | string | [number, number] | [number, number, number, number] | number[];

// ---------- Marker ----------
type MarkerColor = "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "purple" | "pink";
interface Marker {
  id: string;
  t: Flicks;
  duration?: Flicks;
  label: string;
  note?: string;
  color: MarkerColor;
}

// ---------- Zeitabbildung ----------
type TimeMap =
  | { kind: "constant"; speed: number; keepPitch: boolean }
  | {
      kind: "curve"; // Speed Ramp
      preset: "custom" | "montage" | "hero" | "bullet" | "jumpCut" | "flashIn" | "flashOut";
      points: SpeedPoint[]; // Geschwindigkeit über normierte Clip-Zeit u ∈ [0,1]
      sourceDuration: Flicks; // genutzte Quelllänge (fest); Clip-Dauer = Integral
      keepPitch: boolean;
    }
  | { kind: "freeze"; sourceTime: Flicks }; // Standbild
interface SpeedPoint {
  u: number;
  speed: number;
  in?: [number, number];
  out?: [number, number];
} // Bezier-Griffe
// MediaClip bekommt: reverse: boolean  (Quelle wird von hinten nach vorne gelesen)

// ---------- Masken ----------
type MaskShape = "split" | "filmstrip" | "circle" | "rect" | "text" | "brush" | "pen";
interface Mask {
  id: string;
  name: string;
  shape: MaskShape;
  enabled: boolean;
  invert: boolean;
  mode: "add" | "subtract" | "intersect"; // Kombination mehrerer Masken
  params: {
    // alle keyframefähig
    position: Param;
    rotation: Param;
    size: Param;
    /* [w,h] */ feather: Param;
    roundness: Param;
  };
  path?: Param; // pen: number[] (x,y,inX,inY,outX,outY …)
  strokes?: { width: number; points: number[] }[]; // brush
  text?: { content: string; font: string }; // text
  tracking?: { direction: "both" | "forward" | "backward"; dataRef?: string }; // Phase 4
}
// ClipBase bekommt: masks: Mask[]            (Video → Maske: wirkt auf das Clip-Alpha)
// EffectInstance bekommt: masks?: Mask[]     (Anpassen → Maske: begrenzt nur diesen Effekt)

// ---------- Farbe ----------
// Effekt "core.color" (ein Modul, ein Shader); Parameter-IDs:
//  basic.temperature, basic.tint, basic.saturation                        −100…100
//  light.exposure, light.contrast, light.highlight, light.shadows,
//  light.whites, light.blacks, light.brightness                           −100…100
//  fx.sharpen, fx.clarity, fx.grain, fx.fade                              0…100
//  fx.vignette                                                            −100…100
//  hsl.<red|orange|yellow|green|cyan|blue|purple|magenta>.<hue|sat|light> −100…100
//  curve.luma, curve.r, curve.g, curve.b                                  number[] (x,y-Paare 0…1)
//  wheel.lift, wheel.gamma, wheel.gain, wheel.offset                      [r,g,b,y]
//  wheel.intensity                                                        0…100
// Effekt "core.lut": { file: string (Pfad), hash: string, intensity: Param }

// ---------- Transform-Erweiterung (core.transform) ----------
//  scale (einheitlich) | scaleX/scaleY + uniform: boolean, position [x,y], rotation (Grad),
//  flipH, flipV (bool), crop: [left, top, right, bottom] (0…1), cropAspect: string
// Audio (core.volume): gainDb (Param), fadeIn, fadeOut (Sekunden, Param)

// ---------- Anpassungsclip ----------
// GeneratorClip { generatorId: "core.adjustment", params: {}, effects: [core.color, core.lut …] }
// Liegt auf einer Videospur; wirkt auf das zusammengesetzte Bild aller Spuren darunter.

// ---------- Sequenz ----------
// Sequence bekommt: cover?: { kind: "frame"; t: Flicks } | { kind: "image"; mediaId: string }
// MediaAsset bekommt: analysis?: { loudness?: { integratedLufs: number; truePeakDb: number } }
```

**Beispiel (Ausschnitt eines Clips, Schema 2):**

```json
{
  "type": "media",
  "id": "c_1",
  "mediaId": "m_1",
  "stream": "video",
  "start": 0,
  "duration": 9878400000,
  "sourceIn": 0,
  "enabled": true,
  "reverse": false,
  "timeMap": {
    "kind": "curve",
    "preset": "hero",
    "sourceDuration": 14112000000,
    "keepPitch": true,
    "points": [
      { "u": 0, "speed": 1 },
      { "u": 0.4, "speed": 0.3 },
      { "u": 0.6, "speed": 0.3 },
      { "u": 1, "speed": 1.5 }
    ]
  },
  "masks": [
    {
      "id": "k_1",
      "name": "Maske 1",
      "shape": "rect",
      "enabled": true,
      "invert": false,
      "mode": "add",
      "params": {
        "position": { "value": [0, 0] },
        "rotation": { "value": 0 },
        "size": { "value": [0.5, 0.5] },
        "feather": { "value": 10 },
        "roundness": { "value": 0 }
      }
    }
  ],
  "effects": [
    {
      "id": "e_1",
      "effectId": "core.transform",
      "effectVersion": 2,
      "enabled": true,
      "params": {
        "scale": {
          "value": 1.2,
          "keyframes": [
            { "t": 0, "v": 1, "interp": "bezier", "ease": [0.42, 0, 0.58, 1] },
            { "t": 1411200000, "v": 1.2, "interp": "linear" }
          ]
        },
        "position": { "value": [0, 0] },
        "rotation": { "value": 0 },
        "flipH": { "value": false },
        "flipV": { "value": false },
        "crop": { "value": [0, 0, 0, 0] }
      }
    },
    {
      "id": "e_2",
      "effectId": "core.color",
      "effectVersion": 1,
      "enabled": true,
      "params": {
        "light.exposure": { "value": 12 },
        "curve.luma": { "value": [0, 0, 0.25, 0.2, 0.75, 0.82, 1, 1] },
        "wheel.lift": { "value": [0.02, 0, -0.03, 0] }
      }
    }
  ]
}
```

Migration 1 → 2 (JSON-Kette wie bisher): Marker `color: "orange"`, TimeMap `keepPitch: false`, `reverse: false`,
`masks: []`, `core.transform` v1 → v2 (neue Parameter mit Defaults). Test mit Beispielprojekt v1.

---

## 6. Command-Registry und Shortcut-Format

### 6.1 Begriffe

Heute heißt die Undo-Einheit `Command` (`src/editor/command.ts`). Damit nichts verwechselt wird:

- **Aktion / App-Command** (neu): alles, was der Nutzer auslösen kann. Lebt in der Registry.
- **EditCommand** (Umbenennung des bisherigen `Command`): Änderung am Projektmodell mit Undo. Eine Aktion ruft
  null oder mehr EditCommands über `dispatch` auf.

### 6.2 Registry (Entwurf)

```ts
type CommandId = string; // stabil, z. B. "timeline.split"
type CommandCategory = "timeline" | "player" | "basic" | "other";
type ShortcutContext = "global" | "timeline" | "player" | "inspector" | "mediaPool" | "dialog";

interface AppCommand<Args = void> {
  id: CommandId;
  titleKey: string; // i18n, z. B. "cmd.timeline.split"
  category: CommandCategory; // Tab im Kurzbefehle-Dialog
  context: ShortcutContext; // wo die Taste gilt
  icon?: IconComponent;
  defaultBindings?: Binding[]; // mehrere erlaubt, auch keine
  bindable?: boolean; // false = nur anzeigen (z. B. Halte-Modifier)
  allowInTextInput?: boolean; // z. B. Speichern, Exportieren
  repeat?: boolean; // Taste gedrückt halten wiederholt (Bild vor/zurück)
  enabled?(ctx: AppContext): boolean; // z. B. "Clip ausgewählt"
  checked?(ctx: AppContext): boolean; // Schalter (Magnet, Einrasten …)
  run(ctx: AppContext, args: Args): void | Promise<void>;
}

registry.register(cmd); // Features/Effekte registrieren sich selbst
registry.execute("timeline.split"); // Menüs, Buttons, Tasten – immer derselbe Weg
useCommand("timeline.split"); // → { run, enabled, checked, label, shortcutText }
```

`AppContext` enthält lesend Editor-Store, UI-Store, Transport und den fokussierten Bereich.

### 6.3 Tastenkombination (plattformneutral)

```ts
type Binding =
  | { kind: "key"; chord: string } // "Mod+Shift+B", "Alt+ArrowLeft", "Space", "[", "F5"
  | { kind: "wheel"; chord: string } // "Mod+Wheel", "Alt+Wheel", "Wheel"
  | { kind: "click"; chord: string } // "Shift+Click" (z. B. in der Schlüsselbildleiste)
  | { kind: "hold"; chord: string }; // "Hold:Mod" (Ctrl halten = nicht einrasten), "Hold:Alt"
```

- Reihenfolge normiert: `Mod`, `Ctrl` (nur Mac: echte Control-Taste), `Alt`, `Shift`, dann Taste.
  `Mod` = Ctrl unter Windows, Cmd unter macOS.
- Tasten: Buchstaben groß (`B`), Ziffern, `F1`–`F12`, `ArrowLeft/Right/Up/Down`, `Space`, `Tab`, `Enter`,
  `Escape`, `Backspace`, `Delete`, `Home`, `End`, `PageUp/Down`, Zeichen `[ ] ~ ; + - , . /`.
- Erkennung über `KeyboardEvent.key` (Zeichen), AltGr (= Ctrl+Alt unter Windows) wird bei Zeichen entfernt
  (siehe Rückfrage 2). Shift wird bei Zeichen, die Shift erzeugt (`+`, `~`), nicht zusätzlich verlangt.
- Anzeige als Badges: unter Windows „Strg“, „Alt“, „Umschalt“ und Pfeilsymbole, nach Locale.

### 6.4 Konfigurationsdatei (App-Konfiguration, nicht im Projekt)

`%APPDATA%/dev.vx.editor/shortcuts.json`, über Rust atomar geschrieben:

```json
{
  "schemaVersion": 1,
  "activeProfile": "p_eigen",
  "profiles": [
    { "id": "standard", "name": "Standard", "builtIn": true },
    {
      "id": "p_eigen",
      "name": "Eigenes Profil",
      "basedOn": "standard",
      "overrides": {
        "timeline.split": [
          { "kind": "key", "chord": "Mod+K" },
          { "kind": "key", "chord": "Mod+B" }
        ],
        "timeline.deleteLeft": []
      }
    }
  ]
}
```

- Profile speichern **nur Abweichungen** vom Standard. Neue Aktionen nach einem App-Update erhalten
  automatisch ihre Standardbelegung, sofern diese nicht mit einer eigenen Belegung kollidiert. Kollisionen
  meldet ein Hinweis beim Start.
- Eingebaute Profile („Standard“, später „Premiere-Stil“, „DaVinci-Stil“) sind schreibgeschützt.
  „Duplizieren“ legt ein eigenes Profil an.
- Export/Import = genau diese Struktur (ein Profil).
- Gesperrt: Alt+F4, Alt+Tab, Ctrl+Alt+Entf, Win-Kombinationen, Ctrl+Esc, F12 (nur Dev). Warnung bei
  Ctrl+W, Ctrl+R, Ctrl+P, F5, F11 (WebView-Funktionen, die wir abfangen).
- Konfliktregel: pro **Kontext** eindeutig; `global` kollidiert mit allen Kontexten.

### 6.5 Standardprofil (aus den Bildern, mit Ergänzungen)

Alle Zeilen aus Abschnitt 4 des Auftrags werden übernommen. Ergänzungen und Abweichungen:

- Redo zusätzlich Ctrl+Y; Löschen zusätzlich Entf; Ripple-Löschen Umschalt+Entf (heute schon belegt).
- **J** = rückwärts abspielen (Profi-Standard J/K/L; die Vorlage hat nur K/L), (bestätigt).
- Pos1/Ende = Anfang/Ende der Timeline (heute schon belegt).
- Speichern Ctrl+S, Speichern unter Ctrl+Shift+S **kollidiert** mit „Audio extrahieren (Ctrl+Shift+S)“.
  _Vorschlag:_ Speichern unter = Ctrl+Alt+S, Audio extrahieren behält Ctrl+Shift+S, (bestätigt).
- Ctrl+O Öffnen bleibt (nicht in der Vorlage).

---

## 7. UI-Plan

### 7.1 Design-Tokens (`src/app/theme.css`, `:root` + `[data-theme]`)

| Gruppe   | Tokens                                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flächen  | `--surface-0` App-Grund (dunkelster), `--surface-1` Panel, `--surface-2` Panel erhöht/Kopfzeilen, `--surface-input` Eingabefelder (dunkler als Panel), `--surface-hover`, `--surface-active` |
| Linien   | `--line-subtle` (1 px Trenner), `--line-strong` (Rahmen von Feldern), `--line-focus` (Fokus = Akzent)                                                                                        |
| Text     | `--text-1` primär, `--text-2` sekundär/Überschriften, `--text-3` deaktiviert                                                                                                                 |
| Akzent   | `--accent`, `--accent-hover`, `--accent-pressed`, `--accent-text` (Text auf Akzent), `--accent-soft` (Hintergrund aktiver Elemente)                                                          |
| Status   | `--ok`, `--warn`, `--error`, `--info`                                                                                                                                                        |
| Clips    | `--clip-video`, `--clip-audio` (Wellenform unverändert), `--clip-text`, `--clip-effect`, `--clip-adjust` (gedämpftes Ocker), `--clip-image`                                                  |
| Marker   | 8 Farben `--marker-red` … `--marker-pink`                                                                                                                                                    |
| Abstand  | `--sp-1: 4px`, `--sp-2: 8px`, `--sp-3: 12px`, `--sp-4: 16px`, `--sp-6: 24px`                                                                                                                 |
| Radius   | `--r-sm: 4px`, `--r-md: 6px`, `--r-lg: 10px`                                                                                                                                                 |
| Schatten | `--shadow-pop` (Menüs/Tooltips), `--shadow-dialog`                                                                                                                                           |
| Typo     | `--font-ui: "Inter Variable"`, `--font-mono` (Timecodes), Größen `--fs-11/12/13/14`, Gewicht 400/500/600, `font-variant-numeric: tabular-nums` für Zahlen                                    |
| Bewegung | `--dur-fast: 100ms`, `--dur: 140ms`, `--ease-out`; `@media (prefers-reduced-motion)` setzt alle auf 0                                                                                        |
| Größen   | `--h-control: 28px`, `--h-control-sm: 24px`, `--icon: 16px`, `--track-video`, `--track-audio`                                                                                                |

Regel 14 bleibt: Farben/Abstände/Schriften nur über Tokens. Neu: `npm run check` prüft per Skript, dass außerhalb
von `:root`-Blöcken keine Hex-/rgb-Farben stehen (Ausnahme: Wellenform-Tokens).

### 7.2 Bausteine (`src/ui/`)

Button (primär/sekundär/ghost/danger; s/m), IconButton (+Tooltip mit Taste aus Registry), Tooltip, KeyBadge,
Switch, Checkbox, Radio-Kachel/Tile (Masken- und Speed-Vorlagen), Slider (dünne Spur, runder Griff, optional
Verlaufs-Spur, Rastpunkte, Doppelklick = Reset, Pfeiltasten, Shift = feiner), NumberField (Pfeile, Mausrad mit
Fokus, Ziehen an der Beschriftung, Einheit, Min/Max, Präzision), Dial (Drehrad), Select (eigene Listbox,
tastaturbedienbar), SegmentedTabs, Tabs, Section (einklappbar, mit Häkchen „an/aus“, Reset, Keyframe-Raute),
PropertyRow (Label | Steuerung | Raute ‹◇›), KeyframeButton, ResetButton, Chip (+ Plus), ColorSwatchRow (HSL-Kreise),
Eyedropper-Button, CurveEditor (Canvas), ColorWheel (Canvas), Menu/ContextMenu (Tasten rechts, Trenner,
Untermenüs), Dialog, Toast, Skeleton, ProgressBar, EmptyState, Splitter.

### 7.3 Layout

- `AppShell`: Titelzeile | (Asset-Leiste · Player · Eigenschaften) | Timeline über die volle Breite.
- `react-resizable-panels` (vorhanden): Größen in `localStorage` pro App (Layout ist App-Einstellung, nicht
  Projekt). Mindestgrößen so, dass bei 1366×768 nichts überläuft (Asset ≥ 240 px, Eigenschaften ≥ 300 px,
  Player ≥ 360 px, Timeline ≥ 180 px). Ein-/Ausklappen per Doppelklick auf den Splitter oder per Aktion,
  „Layout zurücksetzen“ als Aktion.
- Panels sind gekapselte Komponenten in der Panel-Registry (vorhanden). Ein späteres Andocken braucht nur
  ein anderes Layout-Objekt.
- Abnahme-Größen: 1366×768 (100 %), 1920×1080 (125 %), 3840×2160 (150 %/200 %) per CDP-Screenshots.

### 7.4 Style-Guide-Seite

Nur `import.meta.env.DEV`, Aktion `dev.styleGuide` (Ctrl+Alt+Shift+G). Zeigt jeden Baustein in allen Zuständen
(normal, Hover per Klasse erzwungen, gedrückt, Fokus, deaktiviert, aktiv) sowie Token-Paletten. Dient als
visuelle Abnahme und als Ziel für CDP-Screenshot-Vergleiche.

---

## 8. Risiken und Gegenmaßnahmen

| Risiko                                                                                                                                                                        | Gegenmaßnahme                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Speed-Ramp-Audio mit Tonhöhe behalten** (Qualität, Rechenzeit)                                                                                                              | Ton pro Clip als Job in Rust rendern (ffmpeg `rubberband` ist im FFmpeg-Build enthalten; Kurve stückweise in 10-ms-Segmenten). Vorschau spielt die gerenderte Datei, bis dahin den unveränderten Ton mit Hinweis. Abnahme per Hörtest und Längentest auf das Sample genau.         |
| **Echtzeit-Vorschau mit Farb-Pipeline in 4K**                                                                                                                                 | Ein kombinierter Shader statt vieler Pässe; Arbeitsauflösung = Player-Größe (nicht 4K); float16-Texturen; Proxys. Messung pro Meilenstein (Ziel: 30 fps bei 1080p-Vorschau mit 2 Ebenen + Farbe auf Intel Arc). Rückfall: Vorschauqualität „Halb/Viertel“ im Player-Menü („Voll“). |
| **Vorschau ≠ Export**                                                                                                                                                         | Dieselben WGSL-Dateien, gleiche Geometrie aus vx-core, Golden-Tests mit Toleranz (ΔE) in `npm run check`.                                                                                                                                                                          |
| **Umkehren** (Decoder liest nur vorwärts)                                                                                                                                     | Rückwärts-Intra-Proxy als Job (kurzer GOP, segmentweise mit ffmpeg `reverse`, um Speicher zu begrenzen). Export nutzt Segmente vom Original.                                                                                                                                       |
| **Masken-Tracking**                                                                                                                                                           | Nur Datenmodell und UI jetzt. Tracking erst in Phase 4 (OpenCV/KI-Sidecar).                                                                                                                                                                                                        |
| **Tastenkonflikte mit WebView2/Windows** (Ctrl+F Suchen, Ctrl+P Drucken, Ctrl+R/F5 Neu laden, Ctrl+± Seitenzoom, Ctrl+N neues Fenster, F7 Caret-Browsing, Alt aktiviert Menü) | In Release `AreBrowserAcceleratorKeysEnabled = false` und Seitenzoom aus (Tauri `zoomHotkeysEnabled: false`). Zusätzlich `preventDefault` für jede gebundene Kombination. Tests per CDP mit `Input.dispatchKeyEvent` (kein SendKeys, siehe Lehre vom 17.10.).                      |
| **QWERTZ-Sonderzeichen**                                                                                                                                                      | Erkennung über `event.key` + AltGr-Behandlung; Unit-Tests mit DE- und US-Ereignissen.                                                                                                                                                                                              |
| **Tab-Kürzel vs. Barrierefreiheit**                                                                                                                                           | Siehe Rückfrage 5.                                                                                                                                                                                                                                                                 |
| **Umfang** (mehrere Monate)                                                                                                                                                   | Strikt ein Schritt nach dem anderen; jeder Meilenstein lauffähig; Prioritäten nach Nutzung, nicht nach Vorlage.                                                                                                                                                                    |

---

## 9. Meilenstein 1 – Aufgaben (je ≤ 1–2 h)

| #   | Schritt                                                                                                                                                                         | Abnahme („fertig wenn“)                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1.1 | Token-Satz neu in `theme.css` (Abschnitt 7.1), bestehende Regeln auf neue Tokens umstellen, Prüfskript „keine Farben außerhalb Tokens“ in `check`                               | App sieht gleich oder ruhiger aus; `check` grün; Skript findet absichtlich eingebaute Hex-Farbe                         |
| 1.2 | Inter lokal einbinden (npm `@fontsource-variable/inter`, **Freigabe nötig**), Schriftgrößen 11–14, tabellarische Ziffern für Timecodes/Werte                                    | Timecodes springen beim Abspielen nicht in der Breite; Schrift offline verfügbar                                        |
| 1.3 | Style-Guide-Seite (Dev) + Button, IconButton, Tooltip (mit Platz für Taste), KeyBadge, Switch, Checkbox                                                                         | Alle Zustände sichtbar; Tab-Reihenfolge und Fokusrahmen korrekt                                                         |
| 1.4 | Slider (inkl. Verlaufsspur, Rastpunkte), NumberField (Ziehen, Pfeile, Doppelklick-Reset), ResetButton, KeyframeButton (Optik), Dial                                             | Unit-Tests für Wertebereiche/Runden; Bedienung per Maus und Tastatur                                                    |
| 1.5 | Select, SegmentedTabs, Tabs, Section (einklappbar mit Häkchen), PropertyRow, Chip, Tile                                                                                         | Style-Guide zeigt einen nachgebauten „Verwandeln“-Abschnitt nur aus Bausteinen                                          |
| 1.6 | Menu/ContextMenu, Dialog, Toast, Skeleton, ProgressBar, EmptyState                                                                                                              | Export-Fertig-Meldung als Toast; Esc schließt; Fokus kehrt zurück                                                       |
| 1.7 | Global: dunkle schmale Scrollbars, Auswahlfarbe, reduzierte Bewegung, Splitter-Optik + Speicherung + Ein-/Ausklappen + Layout zurücksetzen                                      | Größen bleiben nach Neustart; Doppelklick klappt ein; Screenshots 1366×768 / 1920×1080 / 4K ohne Überlauf               |
| 1.8 | Bestehende Oberfläche auf Bausteine umstellen: Titelzeile (Autosave-Zeitstempel), Medienpool-Leerzustand, Inspector-Projekteinstellungen, Export-Dialog, Timeline-Toolbar-Optik | Keine Alt-Komponenten mehr in diesen Bereichen; Vergleich mit Referenz-Screenshot im Style-Guide-Abschnitt dokumentiert |

Danach Meilenstein 2 (Registry + Shortcuts). Dessen Aufgabenliste folgt nach Abschluss von M1.

---

## 10. Arbeitsweise

- Ein kleiner Schritt → `npm run check` → `npm run tauri dev` (CDP-Test, **ohne** simulierte Tastendrücke außerhalb
  des WebViews) → Testanleitung → Commit.
- CLAUDE.md nach jedem Meilenstein aktualisieren.
- Grenzen offen ansprechen (Performance, Technik) und Alternativen nennen.

---

## 11. UI-Redesign „CapCut-Gefühl“ (Priorität: vor M2; ersetzt M1 Schritt 1.8)

Stand 2026-10-17 · Status: **freigegeben 2026-10-17**.

**Entscheidungen:** Akzent **B Blau** (`#3d8bfd`) · Ton bleibt wie in der Vorlage **im Videoclip**, getrennt erst nach
„Audio extrahieren“ · Clip-Höhe nach Messung **74 px** · **alle Werkzeuge sichtbar**, auch ohne Funktion (deaktiviert,
Tooltip „kommt mit …“).

Grundlage: alle Bilder in `docs/ui-reference/` (inkl. `timeline1.png`, `timeline2.png`, Unterordner),
Ist-Aufnahme `docs/ui-reference/ist-gesamt.png`, Messungen `docs/ui-reference/MEASUREMENTS.md`
(Skripte `scripts/ui-measure/`), Token-Entwurf `docs/ui-reference/tokens-draft.css`.

### 11.1 Diagnose Ist ↔ Soll (bestätigt, mit Messkorrekturen)

| Thema          | Ist (VX heute)                                                         | Soll (gemessen)                                                                                                     | Korrektur zur Vorgabe                        |
| -------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Spuren         | Video- und Audiospur getrennt, „Vi… HAUPT“, „Audio 1“                  | **Eine Zeile** pro Clip, Ton als Streifen im Videoclip; Audiospur nur bei Bedarf                                    | bestätigt                                    |
| Clip-Höhe      | 58 px Video + 66 px Audio                                              | **74 px** gesamt: Kopf **17**, Bilder **40**, Ton **15**; Spurzeile 76 px                                           | Vorgabe 56 px → gemessen 74 px (Rückfrage 3) |
| Auswahl        | 2 px Orange mit Radius                                                 | **1 px Weiß**, ohne Glow, Radius ≈ 3 px                                                                             | 1 px statt 1,5–2 px                          |
| Freiraum       | Clip füllt die Breite, Spuren oben                                     | Lineal weit über den Inhalt (bei 1:06 Inhalt bis ≥ 2:30), Hauptspur **unten**, darüber leere Fläche                 | bestätigt                                    |
| Lineal         | 24-px-Band, Monospace 11 px                                            | ≈ 20 px, keine Bandfläche, Inter ≈ 10 px grau, lange Ticks mit Beschriftung rechts, feine Zwischenticks             | bestätigt                                    |
| Werkzeugleiste | Titelzeile „Timeline“ + Leiste mit orangen Flächen                     | **32 px**, keine Titelzeile, nackte Strich-Icons 16 px, Zustandsschalter rechts in Akzentfarbe, 1-px-Linie darunter | bestätigt                                    |
| Spurkopf       | 150 px, Label + „HAUPT“-Badge                                          | **124 px**, nur Icons (Typ, Sperren, Sichtbar, Stumm, Mehr); Hauptspur mit **Cover-Feld** 38 px                     | 104 px → gemessen 124 px                     |
| Abspielkopf    | 1 px weiß, ohne Kopf                                                   | ≈ 1 px hell, **hohler** Kopf 11×14 px im Lineal                                                                     | bestätigt                                    |
| Karten/Fugen   | 6 px Fuge, Radius 6 px                                                 | 6 px Fuge `#141414`, Karten `#262626`, Radius ≈ 5–6 px                                                              | Radius 6 statt 8 px                          |
| Kopfzeile      | 38 px                                                                  | **36 px**, gleiche Farbe wie der App-Grund                                                                          | 28–30 px → gemessen 36 px                    |
| Eingabefelder  | 28 px, `#141416`                                                       | **22 px**, `#1c1c1c`                                                                                                | Farbe `#1c1c1c` statt `#161616`              |
| Schrift        | 12 px, Timecodes/Lineal Monospace                                      | **11 px** UI, 12 px Titel/Tabs, keine Monospace                                                                     | bestätigt                                    |
| Akzent         | Orange an vielen Stellen, kollidiert mit den orangen Tonlinien-Spitzen | **ein** Akzent, nur an Zustandsstellen                                                                              | Rückfrage 1                                  |

### 11.2 Datenmodell: Ton im Videoclip („kombiniert“), ohne Bruch

- Das Modell behält getrennte, verknüpfte Clips (Video + Audio, gleiche `linkGroup`). Export, Mix, `resolve()` und
  Undo bleiben unverändert.
- Neu (Schema v2): Audioclip bekommt `embedded: boolean`. `true` = wird **im** Videopartner gezeichnet
  (Ton-Streifen 15 px); seine Spur erscheint nicht, solange sie nur eingebettete Clips enthält.
- Einfügen eines Videos mit Ton → Audio `embedded: true` (Standard). Reine Audiodateien → normale Audioclips auf
  Audiospuren (32 px) unterhalb der Hauptspur.
- **Audio extrahieren** (Strg+Umschalt+S) = `embedded: false` → Clip erscheint auf einer sichtbaren Audiospur und ist
  einzeln bearbeitbar (J/L-Schnitte). **Wiederherstellen** = wieder an den Videopartner ausrichten (Start/Länge) und
  `embedded: true`.
- Migration v1 → v2: verknüpfte Audioclips mit gleicher Position/Länge wie ihr Videopartner → `embedded: true`,
  sonst `false`. Test mit Beispielprojekt v1.
- Bearbeiten eines kombinierten Clips wirkt immer auf beide (besteht schon über `withLinked`).

### 11.3 Spur-Anordnung in der Timeline (Ansicht, kein Modellumbau)

- Reihenfolge von oben: Overlay-/Text-/Anpassungsspuren (26 px) → **Hauptspur** (76 px, Cover-Feld) → Audiospuren (32 px).
- Die Spurfläche ist höher als ihr Inhalt; die Hauptspur sitzt unten im sichtbaren Bereich, darüber Freiraum. Leere
  Spuren (außer der Hauptspur) werden nicht gezeichnet; beim Ablegen über/unter vorhandenen Spuren entsteht eine
  neue Spur (Zielhinweis als dünne Linie).
- Standard-Zoom: Inhalt belegt ≈ 35 % der Breite; das Lineal läuft bis mindestens zur doppelten Inhaltslänge (≥ 1:00).

### 11.4 Meilensteine

Nach jedem Meilenstein: Screenshot in Referenzgröße nach `docs/ui-reference/progress/NN-name.png`, Seite an Seite mit
der Referenz vergleichen (Abstände, Höhen, Radien, Linien, Farben), Abweichungen beheben, dann weiter.

| #       | Inhalt                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Fertig wenn                                                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **R1**  | Tokens aus `tokens-draft.css` übernehmen, Akzent setzen; Bausteine nachjustieren: Steuerhöhe 24 px, Zahlenfeld 22 px, Slider-Griff als Pille 8×14 px, Tabs ohne Unterstrich, Segment-Track `#1c1c1c` / aktiv `#3a3a3a`, Icons 16/14 px mit Strich 1,5, keine Monospace (Timecode/Lineal → Inter tabellarisch); Style-Guide aktualisieren                                                                                                                 | Style-Guide neben der Inspector-Referenz: Höhen ±1 px, Farben aus der Messung  |
| **R2**  | Layout: Kopfzeile 36 px (Menü, „Gespeichert hh:mm“ mit Akzentpunkt, Name mittig, Export 24 px), Karten mit 6 px Fuge / Radius 6, Splitter unsichtbar bis Hover, Timeline ohne Titelzeile, Panel-Titel 12 px                                                                                                                                                                                                                                              | Vollbild 2560×1440 neben `174745.png`: Kopfzeile, Fugen, Karten deckungsgleich |
| **R3a** | Timeline-Gerüst: Werkzeugleiste 32 px, Lineal 20 px (Inter 10 px, Ticks), Abspielkopf mit hohlem Kopf, Spurkopf 124 px mit Icons, Cover-Feld, Hauptspur unten + Freiraum, Spurhöhen 76/26/32, Standard-Zoom und Lineal-Länge                                                                                                                                                                                                                             | neben `timeline2.png` gleich frei und flach                                    |
| **R3b** | Kombinierter Clip: Schema v2 `embedded` + Migration, Clip 74 px (Kopf mit Name-/Dauer-Chips, Ton-Streifen 15 px mit unveränderter Wellenform), Auswahl 1 px weiß, Hover 1 px 35 %, Trim-Griffe bei Hover, 1–2 px Fuge, Speed-Badge bei Auswahl; Audio extrahieren/wiederherstellen                                                                                                                                                                       | neben `timeline1.png`; Undo, Export und Wellenform ohne Regression             |
| **R3c** | Thumbnail-Streifen: echte Einzelbilder im Seitenverhältnis (Rust-Job erzeugt ein Sprite je Clip in fester Dichte, erst grob, dann fein; Canvas zeichnet nur den sichtbaren Ausschnitt)                                                                                                                                                                                                                                                                   | flüssig bei 10-min-Clip, nie blockierend                                       |
| **R4**  | Haptik: Drag ab 4 px, Esc bricht ab, ein Drag = ein Undo; Snapping 6–8 px (Kopf, Kanten, Marker, Sekunden) mit Hilfslinie, Alt = aus; Trim-Tooltip (Dauer/Versatz) + Player folgt der Kante; Auto-Scroll am Rand; Zoom um den Mauszeiger mit 80–120 ms Glättung, Zoom-Schieber, Strg+/−, Umschalt+Z; Alt+Rad waagerecht, Mitteltaste/Leertaste = Hand; Cursor je Werkzeug; Seitenwechsel beim Abspielen; Skimming (S); Magnet-Lücke mit 120-ms-Animation | gemessen: 60 fps bei Drag/Zoom, Eingabe → Bild < 16 ms                         |
| **R5**  | Inspector-Look: Tabs als reiner Text, Segment-Control 24 px, Abschnitte (Checkbox, Titel 11 px mittel, Dreieck, Reset, Raute ‹◇›), Zeilen 34 px, Fußleiste („Als Voreinstellung speichern“, „Auf alle anwenden“), Projekteinstellungen als zweispaltige Liste mit „Ändern“                                                                                                                                                                               | neben `174745.png` / `174713.png`                                              |
| **R6**  | Asset-Browser (Kategorie-Leiste 41 px, Unternavigation als Pills, Raster, Leerzustand mit großer gestrichelter Fläche + Schnellaktionen), Player-Leiste (Timecode aktuell in Akzent / gesamt, Play mittig, Voll/Proxy, Einpassen, Seitenverhältnis, Vollbild), Startseite (großer „Neues Projekt“-Button, Projektraster mit Bild, Name, „Größe · Dauer“, Suche, Ansicht, Papierkorb), Toasts mit „Nicht mehr erinnern“                                   | neben `174646.png` / `174653.png`                                              |
| **R7**  | Feinschliff nach Vorher/Nachher-Vergleich; Anti-„KI-Look“-Checkliste (Auftrag, Abschnitt 8) komplett „nein“                                                                                                                                                                                                                                                                                                                                              | Checkliste dokumentiert; keine Regression bei Wellenform, Undo/Redo, Shortcuts |

Danach geht es mit M2 (Command-Registry, Shortcuts) weiter; die Werkzeugleiste aus R3a bekommt dort ihre Befehle.

### 11.5 Risiken

| Risiko                                                                  | Gegenmaßnahme                                                                                                                                       |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thumbnail-Streifen bei langen Clips (viele Bilder, Speicher)            | Sprite je Clip in fester Dichte (z. B. 1 Bild/s, bei Bedarf feiner), JPEG im Cache, Canvas zeichnet nur den sichtbaren Bereich (wie die Wellenform) |
| Kombinierter Ton verdeckt Sonderfälle (J/L-Schnitte, eigene Lautstärke) | „Audio extrahieren“ trennt sauber; der Inspector-Tab „Audio“ bearbeitet den eingebetteten Ton direkt                                                |
| Ausgeblendete leere Spuren vs. Ablegen                                  | Ablageziele über/unter vorhandenen Spuren mit Linie; neue Spur entsteht erst beim Loslassen                                                         |
| 11-px-Schrift bei 4K                                                    | Größen in CSS-px skalieren mit der Windows-Skalierung; Inter bleibt scharf                                                                          |
| Neue Tokens brechen bestehende Panels                                   | R1 benennt kompatibel um; Style-Guide + Screenshot je Schritt                                                                                       |

### 11.6 Rückfragen

1. **Akzent:** A „Türkis“ (eigener Ton `#22c3cc`, nah an der Vorlage) oder B „Blau“ (`#3d8bfd`, eigenständig, klar
   unterscheidbar von der türkisen Tonlinie und ihren orangen Spitzen)? _Empfehlung: B._
2. **Ton kombiniert im Videoclip** als Standard (Audiospur erst nach „Audio extrahieren“)? _Empfehlung: ja._
3. **Clip-Höhe:** Gemessen sind 74 px (Kopf 17 / Bilder 40 / Ton 15). Messung übernehmen oder bewusst kompakter (≈ 56 px)?
   _Empfehlung: Messung übernehmen, später eine Einstellung „kompakte Spuren“._
4. **Noch nicht gebaute Werkzeuge** (Links/Rechts löschen, Schutz, Zuschneiden, Mikrofon …): bis zur Umsetzung
   **ausblenden** oder deaktiviert zeigen? _Empfehlung: ausblenden, keine toten Knöpfe._
