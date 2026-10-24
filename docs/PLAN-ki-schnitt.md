# Plan „KI-Schnitt“: Claude schneidet in VX Studio

Freigegeben 2026-10-24. Ziel: Der Nutzer sagt Claude (Claude Code / Claude Desktop) „schneide aus diesen Clips ein
Video mit Motion Graphics“, Claude arbeitet live in der offenen App, das Ergebnis ist ein normales Projekt –
jeder Schnitt, Text, Keyframe und jede Grafik bleibt im Inspector bearbeitbar, Strg+Z nimmt Aufträge zurück.

## 1. Entscheidungen (Nutzer, 2026-10-24)

- Anbindung: **MCP-Server in der laufenden App** (kein Chat-Panel, keine API-Kosten, Abo des Nutzers).
- Transkript: **Whisper lokal** (whisper.cpp als Zusatzprozess, Modell bei Bedarf geladen).
- Motion Graphics: **frei und hochwertig** wie „normal mit Claude“ → neuer Baustein **Motion-Graphics-Ebene**
  als **eigene Vektor-Szene** mit EINEM Rust-Renderer für Vorschau (WASM) und Export (Regel 7, Golden-Tests).
  Verworfen: HTML/CSS-Komposition (Headless-Browser im Export, Vorschau ≠ Export), Lottie (für Claude mühsam).
  Ergänzt 2026-10-24: Claude schreibt die Grafiken als **Skript** (siehe K4), nicht nur als fertige Vorlagen.

## 2. Architektur

```
Claude Code ──HTTP (MCP, 127.0.0.1, Token)──▶ src-tauri/src/ai_bridge.rs
                                               │  tools/list: Liste kommt vom Frontend
                                               │  tools/call: Event "ai-call" ─▶ src/ai/bridge.ts
                                               │                               └▶ Tool-Handler → dispatch(EditCommand)
                                               ◀── invoke("ai_reply") ─────────┘
                                               │  Bild-Werkzeuge (Standbild, Kontaktbogen) rendert Rust selbst
                                               │  (keine Videobilder über IPC, Regel 9)
```

- Werkzeuge sind in TS definiert (Name, Beschreibung, JSON-Schema, Handler) neben den Editor-Befehlen
  (`src/ai/tools/`). Sie ändern das Projekt NUR über `dispatch` (Regel 2).
- Zeiten für Claude in **Sekunden** (Dezimalzahl), intern auf das Bildraster der Sequenz gerundet → Flicks.
- Undo: Jeder schreibende Aufruf ist ein Undo-Schritt; `group` fasst mehrere Aufrufe zusammen
  (`mergeKey = ai:<group>`), `vx_batch` führt eine Liste von Operationen als EIN Schritt aus.
- Sicherheit: nur 127.0.0.1, zufälliger Token (App-Konfiguration `ai-bridge.json`), Anfragen mit
  `Origin`-Kopf (Browser) werden abgewiesen, Brücke standardmäßig aus (Befehl `ai.toggleBridge`).
  Dateizugriff nur über bestehende Wege (Import per Pfad wie Datei-Drop).

## 3. Schritte

- **K1 Brücke + Grundwerkzeuge.** ✅ erledigt 2026-10-24 (dazu `vx_set_speed`, `vx_redo`, `vx_select`,
  `vx_new_project`, `vx_set_format`). MCP (JSON-RPC: initialize, tools/list, tools/call, ping) über `tiny_http`.
  Werkzeuge: `vx_get_project` (Sequenz, Spuren, Clips mit Zeiten/Quelle/Effekten/Texten), `vx_list_media`,
  `vx_import_media`, `vx_insert_clip`, `vx_trim_clip`, `vx_split`, `vx_move_clips`, `vx_delete_clips`,
  `vx_add_text`, `vx_set_params` (Effekt-/Generator-Parameter inkl. Keyframes + Easing), `vx_set_animation`,
  `vx_set_transition`, `vx_add_effect`, `vx_catalog` (Effekte, Übergänge, Animationen, Text-Stile/-Vorlagen
  aus den Manifesten), `vx_batch`, `vx_undo`, `vx_seek`. Dialog „Claude verbinden“ mit fertiger
  `claude mcp add …`-Zeile zum Kopieren.
- **K2 Sehen.** ✅ erledigt 2026-10-24 (Werkzeug heißt `vx_render_frames`, mehrere Zeiten je Aufruf). `vx_render_frame` (Sequenzbild über `vx_export::cover`, verkleinert, als MCP-Bild),
  `vx_contact_sheet` (Raster aus Quellbildern eines Mediums mit Zeitstempeln), `vx_analyze_media`
  (Szenenwechsel `scdet`, Stille `silencedetect`, Lautheitsverlauf, Beats) als Jobs mit Cache.
- **K3 Hören.** ✅ erledigt 2026-10-24 (Werkzeuge `vx_transcribe`, `vx_auto_subtitles`; Programm wird nicht
  mitgeliefert, sondern wie das Modell beim ersten Gebrauch geladen; CPU-Build, GPU offen). whisper.cpp (`whisper-cli`) wie ffmpeg als Prozess (Suche wie ffmpeg, im Release mitgeliefert),
  Modell (`ggml-large-v3-turbo-q5_0`, ~550 MB) bei Bedarf von Hugging Face in den App-Cache, Job „transcribe“,
  Wörter mit Zeitstempeln, Cache je Fingerabdruck. Werkzeug `vx_transcript`; Untertitel-Knopf
  „Automatisch (KI)“ wird damit aktiv.
- **K4 Motion Graphics als Skript** — ✅ erledigt 2026-10-25 (K4a–e, Golden max. 0, 6 Vorlagen).
  (Nutzerwunsch 2026-10-24: „wirkliche Skripte schreiben, nicht nur Texte
  aus den Vorlagen“). Generator `core.motion`: Claude schreibt ein **Rhai-Skript** (Rust-eigene Skriptsprache,
  läuft nativ UND in WASM, abgeschottet: kein Datei-/Netzzugriff, Schritt-Limit gegen Endlosschleifen). Das
  Skript bekommt je Bild Zeit `t`, Dauer, Bildgröße und die Werte seiner Parameter und baut eine Vektor-Szene:
  Gruppen (verschieben/drehen/skalieren/Deckkraft), Rechteck (Radius), Ellipse, Linie, Pfad (Bezier, Teilstück
  zeichnen = „Strich wächst“), Text (vx-text, alle Schriften), Bild; Füllung/Kontur/Verläufe (linear, radial),
  Maske, Weichzeichnen, Glühen, Schatten, Mischmodi. Hilfen: Easing (alle CSS-Kurven, Feder), `lerp`, `clamp`,
  Staffelung, Rauschen/Zufall nur mit Startwert (deterministisch). Rendern EINMAL in neuer Crate `vx-motion`
  (tiny-skia + vx-text, Sequenz-Pixel 1:1 wie Text/Sticker) → gleiche Pixel in Vorschau und Export (Regel 7),
  Golden-Tests. **Bearbeitbar:** das Skript meldet seine Parameter (`fn params()`: Name, Typ, Standard,
  Grenzen) → Inspector-Regler, keyframefähig, gespeichert als normale Generator-Parameter (kein neues Schema);
  Skript-Text im Inspector einsehbar/änderbar. Fehler im Skript → Meldung mit Zeile an Claude, Clip zeigt
  Hinweis statt abzustürzen. Teilschritte: K4a `vx-motion` (Szene + Renderer + Golden), K4b Rhai-Anbindung
  (API, Limits, Parameter), K4c Vorschau (WASM, Bild-Cache je Zeit) + Export + Inspector, K4d Werkzeuge
  (`vx_motion_api` = Doku für Claude, `vx_add_motion`, `vx_update_motion`, Prüfen per `vx_render_frames`),
  K4e Vorlagen-Bibliothek (mitgelieferte eigene Startvorlagen: Bauchbinde, Zähler, Fortschrittsbalken,
  Call-to-Action, kinetischer Titel; Claude/Nutzer speichern eigene in der App-Konfiguration).
- **K5 Schnitt-Anleitung.** ✅ erledigt 2026-10-25 (als Werkzeug `vx_editing_guide` über die Brücke statt nur als
  lokaler Skill; Stilvorgaben per `vx_save_editing_style`). Skill `.claude/skills/vx-edit/` für Claude Code: Ablauf (sichten → Plan → Rohschnitt
  → Feinschnitt → Grafiken/Untertitel → Bilder prüfen → Bericht), Regeln für 9:16 (Hook in 1–2 s, Tempo,
  Lesbarkeit, sichere Ränder), Stil des Nutzers (anpassbar).
- **K6 Ende-zu-Ende-Test** mit echtem Material des Nutzers, Messung und Feinschliff.

## 4. Risiken

- Claude „sieht“ Video nur über Standbilder/Transkript → K2/K3 vor ernsthaftem Schnitt.
- Qualität der Grafiken hängt am Renderer → K4a zuerst mit Golden-Tests und Vergleichsbildern prüfen.
- Lange Aufträge: Antwortzeit je Werkzeug klein halten, schwere Arbeit als Job mit Fortschritt.
