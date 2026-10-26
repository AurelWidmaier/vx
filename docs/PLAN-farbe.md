# Plan „Farbe“ – Farb-Workspace (freigegeben 2026-10-25)

Stand: Phase 1 abgenommen (2026-10-26), Phase 2 (Scopes + Pixel-Sampler) umgesetzt, wartet auf Abnahme. Entscheidungen aus Abschnitt 10: alle Empfehlungen angenommen
(Grade als Effekt-Instanzen, feste Layouts, geänderte Reihenfolge, eigener Tracker, LUTs aus `presets/LUTs/`).
Abweichung in Phase 1: Eingabe-LUT kommt mit Phase 3 (zweite Datei-Textur nötig).
Abweichungen in Phase 2: Histogramm mit 512 Klassen (Workgroup-Speicher), Messwerte aus jedem vierten Bildpunkt;
Vektorskop-Rand = Chroma 0,62 (100-%-Zielfelder passen hinein); Scope-Voreinstellungen nur mitgeliefert (eigene
folgen); Scope-Bild für Claude noch nicht (`vx_scopes` liefert Zahlen).

Ziel: ein eigener Arbeitsbereich **Farbe** neben **Schnitt**, der funktional das abdeckt, was man aus Lumetri
(Premiere), dem Color-Modus in Premiere (Beta 2026) und der Color-Seite von Resolve kennt. Eigene Namen, eigene
Icons, eigenes Layout. Alles läuft über das Command-System und ist für Claude per MCP erreichbar. Regel 7 gilt:
jede Farbrechnung gibt es EINMAL, Vorschau = Export, dazu Golden-Tests.

Arbeitsweise (Nutzervorgabe): eine Phase umsetzen, dann `check` und `tauri dev`, Screenshots, Bericht.
Danach **stoppen und auf Abnahme warten**. Das gilt hier statt „durcharbeiten bis stop“.

---

## 1. Ausgangslage im Code (gelesen)

| Bereich          | Heute                                                                                                                                                                                                                                                                                                         | Folge für den Plan                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Effekte          | `effects/<id>/manifest.json` + WGSL, Parameter als `Param` (keyframefähig), gepackt EINMAL in `vx_core::effects::pack_uniforms`, Kette in `resolve::layer_effects`, Reihenfolge über Manifest `order`                                                                                                         | Das Grading baut darauf auf; kein zweites Parametersystem                     |
| Farbe heute      | `core.colorspace` (0), `core.adjust` (10, 15 Regler inkl. Schärfe/Klarheit/Körnung/Verblassen/Vignette), `core.wheels` (20, LGG + Log-Modus), `core.curves` (30, Luma/R/G/B, 64 Stützstellen im Uniform), `core.hsl` (40, 8 Bänder), `core.lut` (50, `.cube`, **trilinear**), `core.mask` mit `target: color` | wird migriert (siehe 3.4)                                                     |
| Uniform-Speicher | `fx: array<vec4f, 256>` = 1024 Werte, eine Datei-Textur (Bindung 5/6)                                                                                                                                                                                                                                         | Kurven mit 1024 Stützstellen passen nicht → **neue Bindung 7: Kurven-Textur** |
| Masken           | je Maske eine Effekt-Instanz, Bezug `core.mask#<id>`, alle Masken als EIN Pass                                                                                                                                                                                                                                | Vorbild für Sekundär-Ebenen und Farbverschiebungen                            |
| Anpassungsclip   | Generator `core.adjustment`, `RenderGraph.adjustments`, wirkt nur auf Medien-Deckung                                                                                                                                                                                                                          | bleibt, bekommt den neuen Grade                                               |
| Farbmanagement   | `ProjectFile.colorManagement: bool` (Schema 8), Eingangsprofile S-Log3/S-Log2/V-Log/C-Log3/Apple Log/F-Log2                                                                                                                                                                                                   | wird in 9b zum Modus (SDR / Breit) ausgebaut                                  |
| Schema           | `PROJECT_SCHEMA_VERSION = 10`                                                                                                                                                                                                                                                                                 | Phase 1 → 11, Phase 7/8b ggf. weitere                                         |
| Layout           | `AppShell` + react-resizable-panels, `layout.ts` speichert Größen, `panel-registry.ts`                                                                                                                                                                                                                        | Workspaces = eigene Layout-Gruppen                                            |
| Kurven-Editoren  | `SpeedCurveEditor.tsx` (455 Z., Punkte ziehen, Umschalt = Achse, Strg = Raster, Geisterpunkt, Kontextmenü), `ToneCurveEditor.tsx` (161 Z.)                                                                                                                                                                    | gemeinsamer `PointCurveEditor` daraus                                         |
| KI               | `src/ai/tools*.ts`, `vx_set_params`/`vx_set_keyframes` kennen `core.adjust` schon                                                                                                                                                                                                                             | eigene Datei `tools-color.ts` je Phase erweitern                              |

## 2. Grundsatzentscheidungen (zur Freigabe)

**E1 – Ein Grade ist eine Gruppe von Effekt-Instanzen, kein neues verschachteltes Modellfeld.**
Der Vorschlag `ColorGrade { layers[] }` aus der Aufgabe wird so abgebildet:

- `core.grade` = **eine Grade-Ebene** (Operation). Sie ist ein Effekt mit den Abschnitten Grundkorrektur,
  Kreativ, Kurven, Farbräder, Zonen und Vignette. Ebene an/aus = `enabled`, Deckkraft = Parameter `mix`, Name =
  Parameter `name`.
- `core.secondary` (HSL-Sekundär) und `core.colorShift` sind **eigene Instanzen**, die über den Parameter
  `layer` ihrer Ebene zugeordnet sind (wie `core.mask#id`).
- Ebenen-Reihenfolge = Reihenfolge im Effekt-Stapel des Clips.

Vorteil: Keyframes, Raute, Zurücksetzen, Effekt-Migration (`upgrade_effects`), Kopieren/Einfügen,
Voreinstellungen, Golden-Szenen und die vorhandenen KI-Werkzeuge funktionieren ohne Neubau. Der in der Aufgabe
genannte „normale Effekt `core.colorGrade`“ ist damit `core.grade`. Kurven bleiben `Points`-Parameter.
Nachteil: Der Gesamt-Grade ist eine Sicht über mehrere Instanzen statt eines einzelnen Objekts. Das kapselt
`editor/grade.ts` (lesen, gruppieren, kopieren).

**E2 – Feste Kette je Ebene, dokumentiert und genau so gerechnet:**
`Eingang → [Ebene: Eingabe-LUT → Weiß/Schwarz → Weißabgleich → Belichtung/Kontrast/Lichter/Schatten → Sättigung →
Kreativ (Look → Verblassen → Dynamik/Sättigung → Tönungen) → Kurven RGB → Farbton-Kurven → Farbräder → Zonen →
Farbverschiebungen → Sekundär-Ebenen nacheinander → Vignette → Mischen mit mix] → nächste Ebene → … → Ausgabe`.
Schärfen läuft als räumlicher Pass vor der Vignette.
Abweichung von der Aufgabe: Schärfen ist räumlich und gehört deshalb nicht zwischen Farbfunktionen, die man in
eine LUT backen kann. Es läuft vor der Vignette. Für den LUT-Export (8b) sind die backbaren Teile damit sauber
von den nicht backbaren getrennt.

**E3 – Graderaum (Arbeitsraum für die Regler) gibt es ab Phase 1 als Abstraktion.**
Die Regler rechnen nicht direkt im linearen Rec.709. Sie rechnen in einem _Graderaum_:

- **SDR-Modus:** Rec.709-codiert, also das Verhalten wie heute.
- **Breiter Modus (9b):** log-codierter, breiter Arbeitsraum (eigene Kurve im Stil von ACEScct bzw.
  DaVinci Intermediate über breiten Primärfarben). Danach folgen Tone-Mapping und Gamut-Kompression auf die
  Rec.709-Ausgabe.

Phase 1 baut nur den SDR-Modus, die Shader bekommen den Raum aber als Parameter. Ohne diese Vorarbeit müsste man
in 9b alle Regler neu abstimmen. Belichtung bleibt in jedem Raum eine lineare Multiplikation mit 2^EV.

**E4 – Eine CPU-Referenz `vx_core::grade` (Rust) rechnet dieselbe Mathematik.** Sie dient dreifach:

1. **Tests:** GPU gegen CPU, Abweichung ≤ 1/255.
2. **LUT-Export:** 33³/65³ werden aus der CPU-Rechnung gebacken, also exakt passend.
3. **Farbabgleich:** Das Fitting optimiert die echten Regler gegen die CPU-Rechnung. Das Ergebnis sind daher
   immer editierbare Parameter.

**E5 – Kurven und Farbton-Kurven sind Texturen.** Rust tastet sie ab (monoton kubisch, 1024 Stützstellen,
Farbton-Kurven zyklisch). Beide Renderer laden eine `r16float`-Textur 1024 × N als neue Effekt-Bindung 7.
Parameter laufen weiter als Uniform: Reglerbewegungen kompilieren nichts neu, nur Kurvenänderungen laden die
Textur neu.

**E6 – „Andockbar“ heißt in Phase 1:** feste Workspace-Layouts. Die Panels sind in der Größe änderbar,
einklappbar und in jedem Fach austauschbar (Fach-Menü „Panel wählen“). Das Layout wird je Workspace gespeichert.
Freies Ziehen und Andocken wie in Premiere ist ein eigener Brocken (Drag-Docking, Tabs, schwebende Fenster).
Ich empfehle, das zurückzustellen (siehe 6, R6).

**E7 – Keine Knoten.** Statt Knoten gibt es einen Ebenen-Stapel mit fester Kette je Ebene (wie im Color-Modus von
Premiere). Für Ein-Personen-Profi-Arbeit reicht das. Parallel-/Layer-Mixer aus Resolve folgen später, falls nötig.

## 3. Datenmodell

### 3.1 Effekte (Manifeste)

- `core.grade` v1: alle Regler aus Abschnitt 4 der Aufgabe als Parameter. Gruppen über `group`, Kurven als
  `Points`, Räder als `color` [R, G, B, Luma], Zonen als feste Paare (Schatten/Lichter) plus `extraZones`
  (Punktliste: Mitte, Breite, Weichheit, Farbe).
- `core.secondary` v1: `layer`, `name`, `basedOn` (original | previous), `mode` (Farbe | Grau),
  `h/s/l` je {min, max, softLow, softHigh}, `denoise`, `blur`, `invert`, Korrektur (Temperatur, Tönung,
  Kontrast, Schärfe, Sättigung, Rad). Formmasken kommen in 6b: `core.mask` mit `target: secondary#<id>`.
- `core.colorShift` v1: `layer`, Bereich (Mitte, Breite, Weichheit), ΔFarbton, ΔSättigung, ΔLuma.
- `core.videoLimiter` v1 (8b).

### 3.2 Projektschema

| Schema | Inhalt                                                                                                                                   | Phase |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 11     | Migration alter Farbeffekte → `core.grade` (Werte 1:1, siehe 3.4); `Sequence.grade?: EffectInstance[]` (Sequenz-Ebene, vorbereitet)      | 1     |
| 12     | `ProjectFile.stills: Still[]` (Medien-Asset + Quelle {clipId, mediaId, Quellzeit} + optional Grade-Kopie + Vorschaubild)                 | 7     |
| 13     | `Sequence.colorGroups: {id, name, effects[]}` + `ClipBase.colorGroup?`                                                                   | 8b    |
| 14     | `colorManagement` → `colorSpace: {mode: sdr \| wide, output}`; altes `true` = SDR mit Eingangsprofilen (Verhalten unverändert, siehe R8) | 9b    |

Der Arbeitsfarbraum ist Projekteinstellung. Ein Wechsel ist ein Command mit Bestätigungsdialog (9b).

### 3.3 App-Konfiguration (nicht im Projekt)

Workspace-Layouts, Scope-Voreinstellungen, Grade-Voreinstellungen (`grade-presets.json`), Zonen-Voreinstellungen.
Tastenprofile bekommen einen eigenen Kontext `color`.

### 3.4 Migration „verlustfrei“

Ziel: Werte bleiben erhalten **und** das Bild bleibt gleich. Golden-Test: altes Projekt vor und nach der
Migration, max. 1 Stufe Abweichung.

- `core.adjust` → Ebene 1. Die heutige Mathematik wird zur Grundkorrektur bzw. zu Kreativ übernommen (nicht neu
  erfunden). Neue Regler kommen dazu, mit neutralem Standard. Körnung und Klarheit aus `adjust` haben kein
  Gegenstück in der Aufgabe. Sie bleiben im Abschnitt Kreativ erhalten, weil sie heute genutzt werden.
- Heute liegen die Räder (20) **vor** den Kurven (30). Die neue Kette hat Kurven vor Rädern. Sind in einem Clip
  beide aktiv, verteilt die Migration sie auf **zwei Ebenen**, damit die alte Reihenfolge exakt erhalten bleibt.
  Die heutige LUT (50, ganz am Ende) wird bei Bedarf zu einer weiteren Ebene „Look“. Eine LUT-Umrechnung im
  Farbmanagement wird zur Eingabe-LUT.
- `core.hsl` (8 Bänder) → `core.colorShift`-Instanzen im Modus „Bänder“ mit derselben Gewichtsfunktion.
- `core.mask target=color` → Formmaske der Ebene (bleibt ein Pass).
- Der Reiter „Anpassen“ zeigt danach nur noch den Knopf „Im Farb-Workspace öffnen“ (Befehl `color.openWorkspace`).

## 4. Phasen

Aufwand in Arbeitsschritten wie bisher (S ≈ 1, M ≈ 2–3, L ≈ 4–6, XL ≈ 7+ Teilschritte mit je check + Commit).

| Phase                                 | Inhalt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Aufwand          | KI/MCP-Werkzeuge                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** Fundament                       | Workspace-Umschalter Schnitt \| Farbe (Kopfzeile, `workspace.edit/color`, Tasten), Farb-Layout (Galerie links als Platzhalter, Player, Scopes-Fach, Grading-Panel, Clip-Streifen + kompakte Timeline), Layout je Workspace gespeichert. `core.grade` + CPU-Referenz `vx_core::grade` + Kurven-Textur (Bindung 7), Graderaum-Abstraktion (nur SDR). **Grundkorrektur**: Weißabgleich (Pipette, Strg = 5×5 bzw. Radius, Schwarz-/Weißpunkt-Pipette), Ton (Weiß/Schwarz zuerst), Sättigung, Auto (einmaliger Vorschlag), Eingabe-LUT. Gemeinsame Regler-Haptik (`GradeSlider`: Doppelklick, Umschalt fein, Alt schnell, Strg Raster, Feld mit Pfeilen, Tooltip 500 ms, Akzent wenn bearbeitet), Abschnittskopf (Häkchen, Zurücksetzen, einklappen, Markierung). Schema 11 + Migration + Golden „alt = neu“. Reiter Anpassen → Knopf. Halbe Auflösung beim Ziehen | XL               | `vx_color_get` (Grade lesbar, Ebenen, Abschnitte), `vx_color_set` (Abschnitte/Werte, Ebene, mehrere Clips, Gesten-Undo), `vx_color_auto` (Vorschlag als Werte) |
| **2** Scopes                          | WebGPU-Compute mit atomaren Zählern, keine Rückgabe des ganzen Bildes an die CPU. Waveform Luma/RGB/YCbCr, Parade RGB/YCbCr, Overlay, Vektorskop YUV (Zielfelder, Hautton-Linie 123°) + HLS, Histogramm RGB/Luma, IRE 0–100 / 0–255. Einstellungen (Intensität, Skala, Auflösung, Farbe/Mono, 8 bit/Float, 601/709/2020, Legal-Grenzen, Voreinstellungen). Zählt nur bei sichtbarem Panel, 10–15 fps beim Abspielen, „nur bei Pause“. Vor/nach Grading umschaltbar                                                                                                                                                                                                                                                                                                                                                                                            | L                | `vx_scopes` (Zahlen: Luma-Perzentile, Clipping %, Kanalmittel/Balance, Sättigungsverteilung, Abstand zur Hautton-Linie; optional Scope-Bild für Claude)        |
| **3** Kreativ + Vignette              | Look-LUT mit Browser (Kacheln am aktuellen Bild, mit/ohne Grundkorrektur, ‹ ›), Intensität, Verblassen, Schärfen ± + Unscharf maskieren, Dynamik mit Hautschutz, Sättigung, Schatten-/Lichtertönung + Balance. Vignette mit Position, Kreis/Ellipse, Mischmodus. LUT: **tetraedrisch** (17/33/65), Import `.3dl` zusätzlich zu `.cube`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | L                | `vx_color_set` erweitert, `vx_luts` (Liste), `vx_color_look` (Look anwenden + Stärke)                                                                          |
| **3b** Monitor-Werkzeuge              | Clip-Raster (Filtern, Sortieren, Gruppieren nach Spur/Szene/gegradet, eine Zeile/Raster, Markierung), Sequenz-/Clip-Ansicht, Solo, Kanalansicht R/G/B/Luma, Pixel-Sampler (RGB/HSL/IRE + Marke in Waveform/Vektorskop), Mini-HUD am Regler                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | L                | `vx_color_clips` (gegradet/ungegradet, Szenen), `vx_sample_pixels` (Werte an Punkten/Bereichen)                                                                |
| **4** Kurven                          | `PointCurveEditor` aus dem Tempo-Editor herausgelöst: RGB-Kurven (Haupt/R/G/B), Farbton vs. Sättigung/Farbton/Luma, Luma vs. Sättigung, Sättigung vs. Sättigung, Hintergrund Histogramm bzw. Verlauf, Pipette (Farbton-Kurven: 3 Punkte), Doppelklick = Kurve zurück, „Alle Kurven zurücksetzen“                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | L                | `vx_color_curves` (Punkte setzen, nach Farbton benannt, z. B. „Himmel entsättigen“)                                                                            |
| **5** Farbräder                       | Schatten/Mitten/Lichter/Gesamt, Luma-Regler, Winkel/Betrag + R/G/B, gefüllter Rand bei Bearbeitung, Lift/Gamma/Gain mit weichen Übergängen. Baut auf `ColorWheel` auf                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | M                | `vx_color_set` wheels (Winkel/Betrag)                                                                                                                          |
| **5b** Zonen + Farbverschiebung       | verschiebbare Grenzen + Weichheit, Zusatz-Zonen, Zonen-Voreinstellungen; Farbverschiebung per Pipette, Auto-Isolierung, Spektrum-Picker; alte 8 Bänder als Modus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | M                | `vx_color_shift`                                                                                                                                               |
| **6** HSL-Sekundär                    | Pipette (+/−, 5×5), Farbe/Grau, H/S/L-Balken mit Grenz- und Weichheits-Dreiecken (Farbton zyklisch), Key-Ansichten, Entrauschen/Weichzeichnen der Maske (separabel), Invertieren, mehrere Ebenen, **Basis Original \| Vorherige (Standard Original)**, Korrektur in der Auswahl                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | XL               | `vx_color_qualify` (Auswahl über Farbe/Bildpunkt/Bereich, gibt Maskenvorschau als Bild zurück), `vx_color_secondary`                                           |
| **6b** Formmasken                     | Ellipse/Rechteck/Stift je Sekundär-Ebene (vorhandene `core.mask`-Mathematik + Griffe), Feather, Keyframes, Mischmodi, Kombination mit HSL. **Tracking**: eigener Punkt-/Flächen-Tracker in Rust (siehe R4). Objektmaske (SAM2/MobileSAM) erst mit KI-Modellverwaltung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | L (+ Tracking L) | `vx_color_window` (Form, Position in Quellpixeln, Track auslösen)                                                                                              |
| **7** Stills, Vergleich, Abgleich     | Galerie, Still aus aktuellem Bild oder Clip + Timecode (±1 Bild), Drag-and-drop-Import, Grade-Kopie; Player: geteilt (Linie ziehbar, senkrecht/waagerecht), nebeneinander, Wischen, A/B-Taste, Differenz, Referenz Original/gegradet; Vergleichs-Scopes. **Abgleich** im Lab (Reinhard / optimaler Transport 1D je Kanal) → Fitting auf Räder/Kurven/Grundwerte über CPU-Referenz, Optionen Sättigung, Zone, Stärke, Hautschutz (YuNet, MIT)                                                                                                                                                                                                                                                                                                                                                                                                                  | XL               | `vx_stills` (aufnehmen, auflisten), `vx_color_match` (Referenz = Still/Clip+Zeit, Optionen → editierbare Werte + Vorher/Nachher-Bild), `vx_compare_frames`     |
| **8** Kopieren/Presets/Anpassungsclip | Grading kopieren/einfügen/einfügen als… (Abschnitte), Ebene/Zone/Farbfeld kopieren; Grade-Voreinstellungen (speichern, umbenennen, löschen, JSON Import/Export, Browser mit Vorschau am aktuellen Bild); Anpassungsclip im Farb-Workspace, Eingabe-LUT dort deaktiviert + Tooltip                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | M                | `vx_color_copy`, `vx_color_paste` (Abschnitte, Zielclips), `vx_grade_presets`, `vx_apply_grade_preset`                                                         |
| **8b** Ebenen-Stufen, Limiter, Export | Gruppen (Schema 13) und Sequenz-Grade, Auswertung Clip → Gruppe → Anpassungsclips → Sequenz → Limiter; `core.videoLimiter`; LUT-Export `.cube` 33³/65³ (gebacken aus der CPU-Referenz, deutliche Warnung zu Vignette/Schärfe/Masken/Sekundär mit Form); `.vxlook`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | L                | `vx_color_group`, `vx_sequence_grade`, `vx_export_lut`, `vx_export_look`                                                                                       |
| **9** Feinschliff                     | Leistung messen und optimieren, Haptik, alle Tests, Doku, `THIRD_PARTY_LICENSES.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | M                | Schnitt-Anleitung um „Farbe“ ergänzen (Ablauf: Scopes lesen → Grundkorrektur → Abgleich → Look → Prüfen)                                                       |
| **9b** Farbmanagement                 | Modi SDR / Breit + Tone-Mapping + Gamut-Kompression, Ausgabe Rec.709 (später Rec.2100 PQ/HLG), Clip-Interpretation (Rec.709, sRGB, S-Log3, V-Log, C-Log2/3, LogC3/4, D-Log, HLG, PQ, Apple Log, F-Log2), Auto-Erkennung über ffprobe-Tags + Hersteller-Metadaten, Wechsel-Dialog, HDR-Skala (Nits) in Scopes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | XL               | `vx_color_space` (Projektmodus, Interpretation je Clip; Wechsel nur mit `confirm: true`)                                                                       |

**Reihenfolge-Vorschlag (geändert, begründet):**

1. **Phase 4 (Kurven) vor Phase 3 (Kreativ).** Der Kurven-Editor und die Kurven-Textur sind Grundbausteine für
   Farbton-Kurven, Sekundär-Balken und den Abgleich. Kreativ braucht dagegen nur Regler, die Phase 1 schon
   liefert.
2. **Der Pixel-Sampler aus 3b kommt mit Phase 2.** Er markiert in Waveform und Vektorskop, ist also Teil der
   Scope-Pipeline. Der Rest von 3b bleibt, wo er ist.
3. **Die Entscheidung zu 9b (Graderaum) fällt in Phase 1, die Umsetzung bleibt in 9b** (siehe E3).
4. Sonst bleibt die Reihenfolge der Aufgabe.

Ergebnis: **1 → 2 (+Sampler) → 4 → 3 → 3b → 5 → 5b → 6 → 7 → 6b → 8 → 8b → 9b → 9.** Stills und Abgleich (7)
kommen vor die Formmasken (6b), weil Tracking das größte Risiko ist und den Abgleich nicht aufhalten soll.
Feinschliff (9) bildet den Abschluss.

## 5. Mathematik (Vorschlag, Abweichungen begründet)

- **Belichtung:** linear × 2^EV, vor dem Graderaum.
- **Weißabgleich:** Bradford-Anpassung (LMS) statt Verstärkung je Kanal. Mischlicht kippt so nicht ins Bunte.
  Temperatur und Tönung bilden eine Achse entlang der Planckschen Kurve bzw. senkrecht dazu, mit Bezug D65.
  Die Pipette rechnet die Werte zurück, die den angeklickten Punkt neutral machen.
- **Weiß/Schwarz zuerst:** als Pegel (lineares Strecken zwischen Schwarz- und Weißpunkt mit weichem Knie),
  danach Lichter/Schatten über weiche Luminanzmasken (smoothstep im Graderaum). Doku-Satz im Panel-ⓘ.
- **Kontrast:** S-Kurve um 0,18 linear (= Graderaum-Mittelgrau), sättigungserhaltend (Verhältnis der Kanäle bleibt).
- **Dynamik:** Gewicht (1 − S)·(1 − Haut), mit Haut = weiche Maske um Farbton ≈ 20–50° im Lab/HSL.
- **Kurven:** monoton kubisch (Fritsch–Carlson, wie `vx_core::curves` heute), 1024 Stützstellen, Farbton zyklisch.
- **HSL-Maske:** in Float, Farbton-Abstand zyklisch, Kanten über smoothstep. Entrauschen = Median 3×3 oder
  Öffnen/Schließen, Weichzeichnen separabel. **Basis Original:** Die Maske wird vor der ersten Ebene aus dem
  Eingang gebildet (Bild merken wie heute `Snapshot::Save`).
- **LUT:** tetraedrisch (ändert bestehende LUT-Bilder minimal → Golden-Referenzen neu, Hinweis im Commit).
- **Scopes:** IRE 0–100 = codiert 0–1 im Ausgaberaum. Die Anzeige sagt klar „Full“ bzw. „Legal 16–235“.
- **Tone-Mapping (9b):** Vorschlag = abgerundete Kurve im Stil von ACES 2.0 bzw. Resolves „DaVinci“-Methode
  (Spitze → 100 nits, weicher Schulterbereich), Gamut-Kompression nach ACES 1.3 (Reference Gamut Compression,
  Abstand je Kanal zur Achse, offen dokumentierte Formel, ACES-Lizenz frei). Begründung: Die Formeln sind
  veröffentlicht und lassen sich gegen colour-science prüfen (wie bei den Log-Profilen).

## 6. Risiken

| #   | Risiko                                                                         | Gegenmaßnahme                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Uniform-Platz: Ebene mit allen Abschnitten > 1024 Werte                        | Kurven in Textur (E5); Sekundär/Verschiebung als eigene Instanzen; Packen prüft die Grenze im Test                                                                                                                                                      |
| R2  | Leistung: viele Pässe je Ebene × Ebenen × 1080p30                              | Neutrale Abschnitte fallen weg (wie heute `is_neutral`), Farb-Abschnitte in EINEM Pass, räumliche Pässe nur wenn aktiv; Ziel: alle Abschnitte aktiv 1080p30 ≥ 30 fps auf Intel Arc (Gerät des Nutzers), Scopes ≤ 2 ms GPU/Bild, gemessen in Phase 1/2/9 |
| R3  | Migration nicht pixelgleich                                                    | Zwei-Ebenen-Trick (3.4), Golden „Migration“, alte Effekte bleiben lesbar bis die Migration bewiesen ist                                                                                                                                                 |
| R4  | Tracking (OpenCV) = große native Abhängigkeit, GPL-/Build-Fragen unter Windows | Eigener Tracker in Rust (Pyramiden-KLT bzw. Template-Match auf GPU); OpenCV nur, wenn das nicht reicht – dann mit Nutzer klären                                                                                                                         |
| R5  | Abgleich: Fitting konvergiert schlecht / unnatürlich                           | Wenige, gut gewählte Freiheitsgrade (Grundwerte → Räder → Kurven nacheinander), Regularisierung zu neutral, Stärke-Regler, immer editierbar                                                                                                             |
| R6  | Freies Andocken                                                                | Nicht in Phase 1 (E6); später eigene Aufgabe                                                                                                                                                                                                            |
| R7  | WebGPU-Compute-Atomics in WebView2 unterschiedlich schnell                     | Fallback: Scope-Zählung auf ¼ Auflösung, Messung in Phase 2                                                                                                                                                                                             |
| R8  | Breiter Modus verändert bestehende Projekte                                    | Standard bleibt SDR, Wechsel nur mit Dialog; alte `colorManagement: true` behält ihr heutiges Verhalten (Profil → linear Rec.709)                                                                                                                       |
| R9  | Gesichtserkennung/SAM brauchen ONNX-Laufzeit                                   | Erst mit der KI-Modellverwaltung (wie Whisper: Download bei Bedarf, SHA geprüft); vorher Hautschutz über Farbton-Maske                                                                                                                                  |

## 7. Feature-Matrix

Quelle: **L** = Lumetri Color/Scopes (Premiere Pro), **CM** = Color-Modus Premiere (Beta 2026), **R** = DaVinci
Resolve Color-Seite, **N** = Nutzervorgabe, **E** = eigene Ergänzung. Phase nach der vorgeschlagenen Reihenfolge.

| Funktion bei Adobe/Resolve                                                                                  | Quelle                       | Unser Pendant                                         | Phase  | Anmerkung                                                       |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------- | ------ | --------------------------------------------------------------- |
| Edit/Color-Arbeitsbereich, Umschalter oben                                                                  | CM, R                        | Workspace **Schnitt \| Farbe**                        | 1      | eine Oberfläche statt Lumetri-Panel + Color-Modus nebeneinander |
| getrennte Tastenbelegungen je Modus                                                                         | CM                           | Kontext `color` in Tastenprofilen                     | 1      |                                                                 |
| Lumetri-Panel als Effekt                                                                                    | L                            | `core.grade` im Effekt-Stapel                         | 1      |                                                                 |
| Eingabe-LUT                                                                                                 | L                            | Grundkorrektur → Eingabe-LUT                          | 1      | auf Anpassungsclips deaktiviert (N)                             |
| Weißabgleich-Pipette, Temperatur, Tönung                                                                    | L                            | dito + Schwarz-/Weißpunkt-Pipette, 5×5                | 1      | Bradford statt Kanalverstärkung                                 |
| Ton: Belichtung, Kontrast, Lichter, Schatten, Weiß, Schwarz                                                 | L                            | dito, Weiß/Schwarz zuerst                             | 1      |                                                                 |
| Auto (Tonwert)                                                                                              | L                            | „Auto“ = einmaliger Vorschlag                         | 1      | nie Dauerzustand                                                |
| HDR-Weiß / HDR-Spiegel                                                                                      | L                            | HDR-Weiß (nur im breiten Modus)                       | 9b     |                                                                 |
| Kreativ: Look, Intensität, Verblasster Film, Schärfen, Dynamik, Sättigung, Schatten-/Lichtertönung, Balance | L                            | Kreativ                                               | 3      | Schärfen negativ, Unscharf maskieren (N)                        |
| Look-Kacheln mit Durchblättern                                                                              | L                            | Look-Browser am aktuellen Bild                        | 3      | mit/ohne Grundkorrektur                                         |
| Styles statt LUTs                                                                                           | CM                           | Grade-Voreinstellungen + `.vxlook`                    | 8/8b   | LUTs bleiben zusätzlich                                         |
| RGB-Kurven                                                                                                  | L, R                         | Kurven RGB                                            | 4      | „Alle zurücksetzen“ (N)                                         |
| Farbton vs. Sättigung / vs. Farbton / vs. Luma, Luma vs. Sättigung, Sättigung vs. Sättigung                 | L, R                         | Farbton-Kurven                                        | 4      | Pipette setzt 3 Punkte                                          |
| Sat vs Lum                                                                                                  | R                            | Sättigung vs. Luma                                    | 4      | E: kleiner Zusatz zur gleichen Ansicht                          |
| Farbräder Schatten/Mitten/Lichter                                                                           | L                            | Farbräder                                             | 5      |                                                                 |
| Lift/Gamma/Gain/Offset                                                                                      | R                            | Schatten/Mitten/Lichter/Gesamt                        | 5      | gibt es schon in `core.wheels`                                  |
| Log-Räder                                                                                                   | R                            | Modus Log (vorhanden)                                 | 5/9b   |                                                                 |
| Zonen mit verschiebbaren Grenzen                                                                            | CM                           | Zonen                                                 | 5b     | Zusatz-Zonen, Voreinstellungen                                  |
| Color Shift (Farbton-Isolierung)                                                                            | CM                           | Farbverschiebung                                      | 5b     | alte 8 HSL-Bänder als Modus                                     |
| HSL-Sekundär (Pipette +/−, H/S/L, Entrauschen, Weichzeichnen, Farbe/Grau, Key-Ansicht)                      | L                            | HSL-Sekundär                                          | 6      | Maske stabil auf Original (N, besser als L)                     |
| Qualifier HSL/RGB/Luma, Highlight-Modus                                                                     | R                            | dito über Key-Ansichten                               | 6      | RGB-/Luma-Qualifier nur über Modus Grau                         |
| mehrere Sekundär-Korrekturen                                                                                | R (Knoten), CM (Operationen) | Liste von Sekundär-Ebenen                             | 6      |                                                                 |
| Power Windows (Kreis, Rechteck, Polygon, Kurve, Verlauf)                                                    | R                            | Formmasken je Sekundär                                | 6b     | Verlauf = E (lineare Maske)                                     |
| Tracker                                                                                                     | R                            | eigener Tracker                                       | 6b     | R4                                                              |
| Magic Mask                                                                                                  | R                            | Objektmaske (SAM2/MobileSAM)                          | später | nach KI-Modellverwaltung                                        |
| Vignette (Menge, Mittelpunkt, Rundheit, Weichheit)                                                          | L                            | Vignette + Position, Form, Mischmodus                 | 3      | besser als L (N)                                                |
| Lumetri Scopes: Waveform, Parade, Vektorskop YUV/HLS, Histogramm                                            | L, R                         | Scopes                                                | 2      | GPU-Compute, nur sichtbar                                       |
| 8-bit/Float, 601/709/2020, Clamp, HDR-Skala                                                                 | L                            | Scope-Einstellungen                                   | 2 / 9b |                                                                 |
| Hautton-Linie                                                                                               | L, R                         | dito, 123°                                            | 2      |                                                                 |
| CIE-Diagramm                                                                                                | R                            | —                                                     | später | E: bei HDR/breitem Modus sinnvoll                               |
| HUD mit Scopes am Regler                                                                                    | CM                           | Mini-HUD                                              | 3b     |                                                                 |
| Clip Grid mit Filtern/Sortieren                                                                             | CM                           | Clip-Raster                                           | 3b     | Gruppierung „gegradet“ (N)                                      |
| Solo (Composite aussetzen)                                                                                  | CM                           | Solo-Modus                                            | 3b     |                                                                 |
| Galerie/Stills, Wipe, Split                                                                                 | R                            | Stills + Vergleichsmodi                               | 7      | Timecode-genaue Aufnahme (N)                                    |
| Vergleichsansicht                                                                                           | L                            | dito, Scopes inkl. Vergleich                          | 7      |                                                                 |
| Color Match + Gesichtserkennung                                                                             | L                            | Farbabgleich                                          | 7      | Sättigung, Zonen, Stärke, editierbar (N, besser als L)          |
| Shot Match                                                                                                  | R                            | Farbabgleich                                          | 7      |                                                                 |
| Farbkarten-Abgleich (Color Chart)                                                                           | R                            | —                                                     | später | E: für Profi-Multicam wertvoll                                  |
| Grade kopieren/einfügen, Einfügen mit Auswahl                                                               | L, R                         | Grading kopieren/einfügen als…                        | 8      |                                                                 |
| Grade-Versionen (lokal/fern)                                                                                | R                            | Grade-Versionen je Clip                               | später | E: A/B zweier Grades                                            |
| Gruppen (Pre/Post-Clip)                                                                                     | R, CM                        | Gruppen-Ebene                                         | 8b     |                                                                 |
| Sequenz-Grade / Timeline-Knoten                                                                             | CM, R                        | Sequenz-Ebene                                         | 8b     |                                                                 |
| Anpassungsebene                                                                                             | L                            | Anpassungsclip (vorhanden)                            | 8      |                                                                 |
| Video Limiter                                                                                               | L                            | `core.videoLimiter`                                   | 8b     |                                                                 |
| LUT exportieren (.cube)                                                                                     | L, R                         | `.cube` 33³/65³ + `.vxlook`                           | 8b     | Warnung bei nicht backbaren Teilen                              |
| ASC CDL (.cdl/.cc)                                                                                          | R                            | —                                                     | später | E: Austausch mit Kamera-/VFX-Leuten                             |
| Farbmanagement-Voreinstellungen, Wide-Gamut-Arbeitsraum (ACEScct-basiert), Tone-Mapping                     | CM, L 2024                   | Modus SDR / Breit                                     | 9b     |                                                                 |
| Eingangsfarbraum je Clip / CST                                                                              | R, L                         | Clip-Interpretation                                   | 9b     | heute schon 7 Profile                                           |
| Auto-Erkennung Log                                                                                          | L 2024                       | ffprobe + Hersteller-Metadaten                        | 9b     |                                                                 |
| DaVinci Wide Gamut / Intermediate                                                                           | R                            | eigener breiter Graderaum                             | 9b     | eigene Kurve, keine Kopie                                       |
| Gamut-Kompression (ACES 1.3)                                                                                | R                            | dito                                                  | 9b     |                                                                 |
| HDR-Ausgabe PQ/HLG, Dolby Vision                                                                            | R                            | später                                                | —      | kein Pflichtziel (N)                                            |
| Rauschminderung (räumlich/zeitlich)                                                                         | R                            | —                                                     | später | E: fehlt auch im CM; eigener Effekt                             |
| Glow, Halation, Film-Körnung                                                                                | R (ResolveFX)                | Körnung vorhanden; Glow/Halation als Effekt           | später | E                                                               |
| Kanalmischer (RGB Mixer)                                                                                    | R                            | —                                                     | später | E                                                               |
| Falschfarben/Zebra                                                                                          | R (FX)                       | Monitor-Überlagerung                                  | später | E: sehr nützlich mit Handy-HDR                                  |
| Knoten (seriell/parallel/Layer-Mixer)                                                                       | R                            | **bewusst nicht**: Ebenen-Stapel mit fester Kette     | —      | E7                                                              |
| Maske aus Bild nach vorigen Abschnitten                                                                     | L                            | **bewusst anders**: Standard Original                 | 6      |                                                                 |
| feste, zentrierte Vignette                                                                                  | L                            | **bewusst anders**: frei                              | 3      |                                                                 |
| zwei parallele Oberflächen (Panel + Modus)                                                                  | L + CM                       | **bewusst anders**: ein Workspace, Inspector verweist | 1      |                                                                 |
| Scopes erhöhen CPU-Last spürbar                                                                             | L                            | **bewusst anders**: GPU, nur sichtbar, gedrosselt     | 2      |                                                                 |
| keine LUT-Erstellung im CM                                                                                  | CM                           | **bewusst anders**: LUT- und Look-Export              | 8b     |                                                                 |

## 8. MCP: was Claude damit kann

Alle Werkzeuge liegen in `src/ai/tools-color.ts`, laufen über Commands und erzeugen einen Undo-Schritt je Aufruf.
Zeiten und Wortbindung funktionieren wie bisher. Grundsatz: **Claude bekommt Zahlen, nicht nur Bilder.**
`vx_scopes` liefert Messwerte, mit denen Claude gezielt korrigieren kann (z. B. „Mitten 4 % zu grün“,
„1,8 % Lichter abgeschnitten“). Bilder vorher/nachher gibt es über die vorhandenen `vx_render_frames`.
Die Schnitt-Anleitung bekommt einen Abschnitt „Farbe“ mit Ablauf und Grenzwerten, etwa Hautton auf der Linie
±5°, Schwarz nicht unter 0 IRE, Lichter für Web ≤ 100 IRE.

## 9. Tests und Abnahme je Phase

- Rust: jede Funktion der CPU-Referenz mit Unit-Tests, außerdem Kurven im Bereich, Farbton zyklisch über 0°,
  Weiß/Schwarz vor Ton, LUT-Rundlauf (Identität 33³ ≤ 1e-4), Migration alt → neu.
- Golden (`npm run golden`): GPU-Vorschau gegen wgpu-Export und gegen die CPU-Referenz (neuer Vergleich),
  ≤ 1/255. Szenen: Teal-Orange, Hautton per Sekundär, „Maske Original bleibt stabil, wenn Ebene 1 sich ändert“,
  Migration.
- Vitest: Zieh-Geste = 1 Undo-Schritt, Kopieren/Einfügen, Voreinstellung laden, Ebenen-Reihenfolge, Wechsel des
  Arbeitsraums nur mit Bestätigung, KI-Werkzeuge.
- Leistung: 1080p30 mit allen Abschnitten ≥ 30 fps, Scopes ≤ 2 ms je Bild auf der GPU, gemessen in der App.
- Je Phase: Screenshots, Testanleitung, offene Punkte, Commit-Vorschlag.

## 10. Offene Fragen an den Nutzer

1. **Andocken:** Reichen in Phase 1 feste Layouts mit austauschbaren Panels (E6), oder ist freies Andocken Pflicht?
2. **Modell (E1):** Ist ein Grade als Gruppe von Effekt-Instanzen in Ordnung, statt eines verschachtelten
   `ColorGrade`-Objekts? Ich empfehle das.
3. **Reihenfolge:** Passt die geänderte Reihenfolge (Kurven vor Kreativ, Stills vor Formmasken)?
4. **Tracking:** Eigener Tracker in Rust statt OpenCV, OpenCV nur bei Bedarf?
5. **Looks/LUTs:** Sollen eigene Looks mitgeliefert werden (Quellen klären), oder reichen die LUTs aus
   `presets/LUTs/`?

## Quellen der Recherche

- Adobe Community, „Now in Beta: Introducing Color Mode“ – https://community.adobe.com/announcements-732/now-in-beta-introducing-color-mode-1557519
- Digital Production, „Adobe brings Color mode to Premiere beta“ (2026-04-15) – https://digitalproduction.com/2026/04/15/adobe-brings-color-mode-to-premiere-beta/
- ProVideo Coalition, „Burning Questions about … Color Mode“ – https://www.provideocoalition.com/burning-questions-about-adobe-premiere-betas-new-dedicated-color-mode/
- The Post Flow, „Premiere’s New Color Mode vs Lumetri vs Resolve“ – https://thepostflow.com/post-production/premiere-color-mode-vs-lumetri-vs-resolve/
- PetaPixel (2026-04-15) – https://petapixel.com/2026/04/15/adobe-premieres-new-color-mode-is-a-first-of-its-kind-color-editing-experience/
- Adobe Blog, Farbmanagement-Updates (2024-09-10) – https://blog.adobe.com/en/publish/2024/09/10/adobe-introduces-major-color-management-updates-adobe-premiere-pro-beta
- Adobe, „Automatically match color“ – https://helpx.adobe.com/ee/premiere-pro/how-to/automatically-match-color.html
- Frame.io, „Complete Premiere Pro Color Correction Guide“ – https://blog.frame.io/2024/08/25/complete-2024-premiere-pro-color-correction-guide/
- Evergreen Help Wiki, „Lumetri Color – Premiere Pro“ – https://helpwiki.evergreen.edu/wiki/index.php/Lumetri_Color_-_Premiere_Pro
- Blackmagic, „DaVinci Resolve 17 Wide Gamut Intermediate“ – https://documents.blackmagicdesign.com/at/InformationNotes/DaVinci_Resolve_17_Wide_Gamut_Intermediate.pdf
- ACES Central, Gamut Compression – https://community.acescentral.com/t/gamut-compression-seminar/4080
- Blackmagic Forum, CST-Einstellungen – https://forum.blackmagicdesign.com/viewtopic.php?p=1154294

Grenzen der Recherche: Die offiziellen Adobe-Hilfeseiten zu Lumetri-Abschnitten und Lumetri-Scopes (8 bit/Float)
und das Resolve-Handbuch kamen über die Suche nicht direkt. Die Details dazu stammen aus Tutorials. Der Color-Modus
ist Beta, Angaben können sich ändern. Gesichert ist: Zonen, Operationen auf Clip-/Gruppen-/Sequenzebene, Clip-Raster
mit Filtern, Solo, HUD mit Scopes, Color Shift, ACEScct-basierter Arbeitsraum. Noch offen ist dort: keine
LUT-Erstellung, HSL-Keying ausstehend, keine Rauschminderung.
