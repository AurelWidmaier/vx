# VX Studio – Videoeditor

Desktop-Videoeditor für Windows (Mac später). Bedienung einfach wie CapCut, Architektur
erweiterbar bis Profi-Niveau (Premiere/Resolve). Fokus anfangs: 9:16, außerdem 16:9 und 1:1.
**Ziel ist professionelle Nutzung:** keine Abkürzungen, die Qualität begrenzen (10-bit/HDR,
Farbmanagement, ProRes/DNxHR, exakte Timecodes, Projektsicherheit, 4K-Performance).

## Entscheidungen (freigegeben 2026-10-16)

- Timeline: magnetische Hauptspur als Standard, umschaltbar. Das Modell erlaubt immer Lücken.
- Nutzung: zunächst nur für den Eigentümer (auch beruflich). FFmpeg ist ein GPL-Build (gyan full);
  vor einer Weitergabe der Software Lizenz neu prüfen (LGPL-Build, Code-Signing).
- Material: Handyvideos (HEVC, VFR, Rotation, ggf. HDR) bis 4K.
- Name: **VX Studio** (seit 2026-10-20, vorher Arbeitstitel „VX“), Projektdatei `.vxproj`, Identifier `dev.vx.editor`
  (bewusst unverändert: App-Daten, Backups, LUTs und Tastenprofile bleiben am selben Ort). Logo: eigenes Motiv
  `src-tauri/icons/source/vx-studio-logo.svg` (V aus zwei Strichen); Icons mit
  `npx tauri icon src-tauri/icons/source/vx-studio-logo-1024.png -o src-tauri/icons` (Android/iOS-Ordner danach löschen).
- UI-Sprache: Deutsch + Englisch über i18n.
- Akzentfarbe: eigenes **Blau** (`--accent`, seit UI-Redesign 2026-10-17; vorher Orange). Genau ein Akzent, nur an
  Zustandsstellen (aktiver Tab, Schalter, Primärbutton, Fokus), nie auf Clip-Auswahl oder großen Flächen.
- UI-Referenz: `docs/ui-reference/NOTES.md` (Screenshots selbst sind nicht versioniert).

## Stack

- Tauri 2 (Rust) + React 19 + TypeScript (strict) + Vite
- Zustand + Immer (Store, Undo über Patches), Vitest
- vx-core (Rust) nativ + WASM: Zeit, Modell, Validierung, Migration, Keyframes, resolve()
- Vorschau: WebCodecs + WebGPU im Worker, mp4box.js, AudioWorklet
- Export: FFmpeg-Sidecar (Prozess, nicht gelinkt) + wgpu, dieselben WGSL-Shader
- Später: KI als optionaler Zusatzprozess (Whisper usw.)

## Architekturregeln (verbindlich)

1. Das Projektmodell ist die einzige Wahrheit. UI und Renderer lesen nur das Modell.
2. Änderungen am Modell NUR über `dispatch(command)`. Keine direkte Mutation.
3. Zeiten immer als Flicks (Ganzzahl, 1 s = 705_600_000), Bildraten als Rational. Nie Float-Sekunden im Modell.
4. Keine Einzelspur-Annahmen. Sequenzen haben immer n Spuren.
5. Jeder Parameter ist `Param<T>` (keyframefähig), auch Transform, Deckkraft und Lautstärke.
6. Effekte leben nur in `effects/<id>/` (manifest.json + .wgsl). Kein Effektcode in UI oder Renderer.
7. Vorschau und Export nutzen dasselbe `vx-core::resolve()` und dieselben Shader.
8. Schwere Arbeit (Decode, Thumbnails, Waveforms, Proxys, Export) nie im UI-Thread: Rust-Jobs oder Worker.
9. Keine Videobilder über Tauri-IPC. Medien über `vxmedia://`, IPC nur für Metadaten und Events.
10. Schemaänderung = schemaVersion erhöhen + Migration + Test.
11. TS-Modelltypen werden generiert (`npm run gen:types`), nie von Hand in `packages/shared-types` ändern.
12. Panels sind eigenständig und über die Panel-Registry angemeldet.
13. Eigenes Design: keine Logos, Namen, Icons oder Texte von CapCut.
14. Farben, Abstände, Schriften nur über Design-Tokens in `src/app/theme.css`.
15. **Alles ist ein Command:** Jede Nutzeraktion ist ein registrierter
    App-Command (stabile ID, Titel, Kategorie, Kontext, enabled/checked, Handler, Standard-Tasten). Menüs,
    Buttons, Kontextmenüs und Tasten rufen nur `registry.execute(id)` auf; keine Tastenlogik in Komponenten.
    Tastenbelegungen sind Profile in der App-Konfiguration, nie im Projekt.

## Konventionen

- TS: strict, kein `any`, Komponenten PascalCase, Hooks `useX`, Befehle `XxxCommand`, benannte Exporte.
- Rust: `cargo clippy -D warnings`, rustfmt, Fehler mit `thiserror`, keine `unwrap()` außer in Tests.
- Nicht offensichtliche Entscheidungen im Code kommentieren (Warum, nicht Was).
- Jede Logik in vx-core bekommt Unit-Tests. Rendering bekommt Golden-Tests.
- Sprache: Code und Bezeichner Englisch, Kommentare Deutsch oder Englisch, UI-Texte über i18n (de/en).

## Befehle

- `npm install` – Abhängigkeiten
- `npm run tauri dev` – App im Dev-Modus
- `npm run check` – tsc, eslint, prettier, vitest, cargo fmt, clippy, cargo test (vor jedem Commit)
- `npm test` – nur Frontend-Tests (vitest)
- `npm run format` – Prettier über alles (`cargo fmt --all` für Rust)
- `npm run release` – Release-Build mit FFmpeg (Installer `target/release/bundle/nsis/VX Studio_<version>_x64-setup.exe`).
  `scripts/prepare-ffmpeg.mjs` verlinkt ffmpeg/ffprobe aus `VX_FFMPEG_DIR`/PATH nach `src-tauri/binaries/`
  (nicht im Git); `src-tauri/tauri.release.conf.json` fügt sie als `externalBin` hinzu (nur Release, Dev bleibt schnell).
- `npm run gen:types` – TS-Typen aus vx-core erzeugen (ts-rs → `packages/shared-types`, Import `@vx/shared-types`)
- `npm run build:wasm` – vx-core als WASM nach `src/engine/core-wasm` (läuft automatisch vor dev/build/check).
  Voraussetzung: `cargo install wasm-bindgen-cli --version 0.2.129 --locked` (Version = Crate `wasm-bindgen` in Cargo.lock).

ts-rs versteht nicht alle serde-Attribute (`try_from`, `into`, `transparent`) und warnt dann.
Stattdessen Serialize/Deserialize von Hand implementieren (siehe `Rational`, `FrameRate`).

App von außen prüfen (UI-Zustand abfragen, Klicks/Tasten auslösen): App mit
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"` starten, dann
`node scripts/cdp-eval.mjs "<JS-Ausdruck>"`. DevTools im Browser: `edge://inspect`.
Im Dev-Modus liegen Stores und Datei-Aktionen unter `window.__vx` (`editor`, `ui`, `actions`).
Native Dialoge (Datei, Rückfragen) blockieren CDP-Aufrufe; sie lassen sich per UI Automation
auslesen bzw. per `WM_CLOSE` schließen (= Abbrechen).

Hinweis Windows: Falls `cargo` nicht gefunden wird, ist der PATH der Shell veraltet –
Terminal neu öffnen oder `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"`.

## Arbeitsweise

- Immer genau EINE Aufgabe aus dem Plan umsetzen, dann `check` + `tauri dev` prüfen.
- Danach: Testanleitung für den Nutzer + Vorschlag für die Commit-Nachricht.
- Grenzen offen ansprechen und Alternativen nennen statt Halbfertiges zu bauen.
- Nach jedem Meilenstein diese Datei aktualisieren (Abschnitt Projektstand).

## Projektstand

- Phase 1 (Fundament).
- Erledigt: Planung, Umgebungs-Check, Aufgabe 1 (Toolchain), Aufgabe 2 (Tauri + React + TS, ESLint, Prettier, rustfmt, Clippy, dunkles Fenster),
  Aufgabe 3 (Cargo-Workspace im Root mit `crates/vx-core` + `src-tauri`, `effects/`, vitest, volles `check`),
  Aufgabe 4 (App-Rahmen: Panel-Registry `src/app/panel-registry.ts`, 4 Platzhalter-Panels in `src/panels/`,
  Trenner via react-resizable-panels v4, Theme-Tokens, i18n de/en mit i18next, Icons lucide-react).
  Aufgabe 5 (`vx-core::time`: Flicks, Rational, FrameRate, Rundung, Samples, SMPTE-Timecode inkl. Drop-Frame),
  Aufgabe 6 (`vx-core::model` v1 mit serde + ts-rs, Beispiel `crates/vx-core/fixtures/example-project.json`,
  Roundtrip-Tests in Rust und TS). Abweichung vom Planentwurf: `VideoInfo` hat `bitDepth` und
  `color {primaries, transfer, matrix, range}` statt `colorSpace/hdr` (Profi-Farbmanagement ohne späteren Schemabruch).
  Aufgabe 7 (`vx-core::validate`: alle Invarianten, sammelt alle Verstöße; `vx-core::migrate`: `load_project`/`save_project`,
  Migrationskette auf JSON-Ebene, Schema 0 → 1 als Muster, neuere Schemas werden abgelehnt).
  Aufgabe 8 (`crates/vx-core-wasm` + `src/engine/core.ts`/`useCore()`; Player-Timecode kommt aus WASM; Vitest prüft WASM gegen Rust-Werte).
  Aufgabe 9 (`src/editor/`: Command-Interface, History mit Immer-Patches + `mergeKey`/`endGesture`,
  Zustand-Store `useEditor` mit `dispatch/undo/redo`, Dirty-Flag, Dev-Validierung via WASM nach jedem Befehl;
  Strg+Z/Y/Umschalt+Z; Inspector-Format 9:16/16:9/1:1 als erster echter Befehl; Spuren kommen aus dem Modell).
  Aufgabe 10 (Startseite mit Formatwahl + „Zuletzt geöffnet“; Datei-Menü; Strg+N/O/S/Umschalt+S;
  Rust `src-tauri/src/project_io.rs`: atomar speichern (Temp + fsync + rename), nur valide Projekte,
  10 Backups pro Projekt in `%APPDATA%/dev.vx.editor/backups/<projektId>`, Öffnen mit Migration;
  Rückfrage bei ungespeicherten Änderungen auch beim Fenster-Schließen; Name folgt Dateiname bei „Speichern unter“).
  Aufgabe 11 (`crates/vx-media`: ffmpeg/ffprobe als Prozess – Suche `VX_FFMPEG_DIR` → neben vx.exe → PATH,
  ohne Konsolenfenster; `probe()` → Art, exakte Dauer über Zeitbasis-Ticks, Bildrate, VFR-Erkennung mit
  Einrasten auf Standardraten, Rotation im Uhrzeigersinn, Bittiefe, Farbe inkl. Ableitung fehlender Werte;
  Tauri-Command `probe_media`; Integrationstest erzeugt echte Dateien mit ffmpeg).
  Aufgabe 12 (Import per Dialog und Datei-Drop aus dem Explorer; `inspect_media` = ffprobe + Fingerabdruck
  (Größe, mtime, BLAKE3 über erstes/letztes MB); bis zu 4 Analysen parallel, Platzhalter während der Analyse;
  ein Undo-Schritt pro Import; Duplikate (gleicher Pfad) werden übersprungen; Fehler gesammelt und verständlich
  gemeldet; Medienpool-Kacheln mit Dauer + Hinweisen HDR/10-bit/VFR; Auswahl (Strg+Klick, Strg+A), Entf entfernt
  nur unbenutzte Medien).
  Aufgabe 13 (`crates/vx-jobs`: Jobqueue mit Priorität, begrenzter Parallelität, Fortschritt, Abbruch,
  Panic-Schutz; Events `job-update` ans Frontend, Anzeige in der Titelleiste. Thumbnails: `vx-media::thumbnail`
  (Poster-Frame bei 10 % / max. 3 s, Auto-Rotation, HDR-Tonemapping mit Fallback), Cache
  `%LOCALAPPDATA%/dev.vx.editor/thumbs/<partialHash>-<size>.jpg`, Anzeige über Asset-Protokoll
  (`$APPCACHE/**`), Abbruch beim Projektwechsel. Gemessen: 16 Dateien → alle Thumbnails in 2,3 s,
  längster UI-Frame 49 ms).
- Reihenfolge geändert (Nutzerwunsch 2026-10-16: schneller bedienbar): erst Timeline (22–26), dann
  Wiedergabe (16, 17, 19–21), danach Proxys/Waveforms (14, 15) und Export.
  Aufgabe 22+23 (Timeline aus dem Modell: n Spuren, Video oben/Audio unten, Hauptspur = unterste Videospur
  mit Badge; Lineal mit zoomabhängigen Abständen; Zoom per Buttons und Strg+Mausrad um den Mauszeiger;
  Abspielkopf per Klick/Ziehen im Lineal, bildgenau; Clips mit Posterbild-Streifen. Einfügen per Ziehen
  (Pointer-Events, `src/editor/media-drag.ts`, Drop-Ziel über `data-track-id`) oder „+“ an der Kachel;
  `insertMediaClip`: Video + verknüpfter Ton, Länge auf ganze Frames, magnetisch an der nächsten Clip-Grenze
  mit Ripple über alle Spuren, sonst frei an der Mausposition; belegte Spur → neue Spur; Bilder 5 s.
  Gemeinsame Stores: `useTransport` (Abspielkopf), `useUi.magnetic`.
  Frontend-Zeitrechnung `src/editor/time.ts` (BigInt, gleiche Regeln wie vx-core)).
  Aufgabe 24–26 (`src/editor/commands/clips.ts`: moveClips/trimClip/splitClips/deleteClips. Regel der
  magnetischen Hauptspur: nach jeder Änderung lückenlos ab 0 (`compactMain`), verknüpfte Partner wandern
  mit; Überlappungen auf anderen Spuren → betroffener Clip weicht auf freie/neue Spur aus (`resolveOverlaps`).
  Umordnen nach neuer linker Kante vs. Mitte der Nachbarn. Trim begrenzt durch Quelle, 1 Frame, Nachbarn
  (außer beim Rippeln); Partner werden mitgetrimmt. Split ohne Auswahl = Hauptspur unter dem Kopf.
  UI `src/panels/timeline/clip-drag.ts`: Vorschau während des Ziehens, ein Befehl beim Loslassen, Einrasten
  an Kanten/Abspielkopf (8 px), Esc bricht ab. Auswahl in `useUi.selectedClips` (inkl. Partner).
  Tasten: Entf, Umschalt+Entf (Ripple), Strg+B (Teilen); Toolbar Schere/Papierkorb).
  Aufgabe 16 (`src-tauri/src/media_protocol.rs`: `vxmedia://` mit Range-Requests, max. 8 MB pro Antwort,
  nur freigegebene Projektmedien (`allow_media_paths`, `useMediaAccess`), sonst 403; `mediaUrl()`).
  Aufgabe 19 (`vx-core::resolve`: aktive Clips je Spur, Quellzeit inkl. Geschwindigkeit, ausgeblendete/stumme
  Spuren, Keyframes Hold/Linear/Bezier (CSS-cubic-bezier) in Quellzeit; WASM-Klasse `Timeline`
  mit `setProject`/`resolve`).
  Aufgabe 17 (Vorschau-Bild: `src/engine/video-source.ts` liest nur `moov` (mp4box), lädt Samples per Range,
  decodiert ab GOP-Anfang mit WebCodecs (Hardware), Edit-List beachtet; `compositor.ts` WebGPU mit
  Quell-Rotation, „contain“, Clip-Transform, Deckkraft; `preview-engine.ts` fasst Anfragen zusammen.
  WICHTIG: Decoder-Ausgaben, die nicht gebraucht werden, sofort `close()` – Hardware-Decoder haben wenige
  Puffer, sonst hängt `flush()`. Canvas vor jedem Zeichnen auf das eigene GPU-Gerät prüfen (StrictMode)).
  Getestet in WebView2/Intel Arc: H.264, HEVC, HEVC 10-bit, VP9, AV1, AAC dekodierbar; ProRes nicht → Proxy.
- Offen (Vorschau): Decoder + Compositor in einen Worker (OffscreenCanvas) verlegen; mp4box meldet unbekannte
  Metadaten-Boxen (z. B. `©swr`) als Fehler in der Konsole – harmlos, nicht abschaltbar.
- Wichtig: Tauri fängt Datei-Drops nativ ab → HTML5-Drag&Drop im WebView ist aus. Interne Ziehvorgänge
  (Pool → Timeline, Clips verschieben) mit Pointer-Events bauen.
- Release-Build (2026-10-17): NSIS-Installer ~120 MB (FFmpeg gyan full), pro Nutzer installiert. Release-Profil
  bewusst ohne `panic = "abort"` (sonst greift der Panic-Schutz der Jobqueue nicht). Geprüft: App startet,
  Import + Thumbnail mit mitgeliefertem FFmpeg bei PATH ohne FFmpeg.
  Achtung bei UI-Tests: SendKeys/SetForegroundWindow nie verwenden – Windows verweigert den Fokuswechsel und die
  Tasten landen in fremden Programmen. Native Dialoge nur per WM_CLOSE schließen.
- Autosave (2026-10-17): `src/editor/autosave.ts` sichert 5 s nach der letzten Änderung (spätestens alle 30 s)
  nach `%APPDATA%/dev.vx.editor/autosave/<projektId>.vxproj` + `.json` (nie in die Nutzerdatei, ohne Validierung,
  damit auch Kaputtes rettbar ist). Gelöscht nach Speichern, „Nicht speichern“ oder Undo zum gespeicherten Stand.
  Startseite zeigt Übriggebliebenes (= Absturz) mit „Wiederherstellen“/„Verwerfen“; wiederhergestellt gilt als
  geändert (`forcedDirty`) und speichert an den ursprünglichen Ort.
- Weitere Crates (vx-media, vx-render, …) entstehen erst mit ihrer Aufgabe.
  Aufgabe 20/21 (Wiedergabe, im Fenster gemessen: Dauerwiedergabe 30 fps, max. 1 Bild Verzug, Uhr = Echtzeit;
  Start/Scrub ~0,15–0,25 s bei 1-s-GOP. Takt = Audio-Uhr (`src/engine/playback.ts`), Ton als Vorschau-WAV
  (`request_preview_audio`), Clips sample-genau geplant (Gain, Speed). `VideoSource.playFrame`: eigener
  Wiedergabe-Decoder, hält max. 1 Bild voraus, verwirft überholte Bilder schon im `output`-Callback, Aufholen
  in enger Schleife mit 30-ms-Budget, Neustart nur wenn näherer Keyframe existiert, `flush` am Dateiende nicht
  blockierend; veraltete Bilder werden nicht gezeigt (Engine lässt vorheriges Bild stehen). Vorwärmen der Clips
  der nächsten Sekunde. Tasten: Leertaste, K, L, ←/→ (Umschalt = 1 s), Pos1/Ende. Jede Bearbeitung pausiert.
  `PanelErrorBoundary` um jedes Panel: ein Fehler legt nicht mehr die ganze App lahm.)
- Wiedergabe-Ruckeln alle 0,5 s behoben (2026-10-20): Der Wiedergabe-Decoder lud Sample-Daten erst bei Bedarf in
  30er-Blöcken und wartete darauf – bei 60-fps-Material (Kamera, 50 Mbit/s, Datei im OneDrive-Ordner) hing jedes
  Laden 130–170 ms. Jetzt lädt `VideoSource.prefetch` 120 Samples (≈ 2 s) im Hintergrund voraus, Ladeaufträge laufen
  der Reihe nach (`requestBytes`). Gemessen mit dem Originalclip: vorher p95 144 ms, nachher 30 fps, p95 35 ms.
- Offen (Vorschau-Tempo): Scrub/Start ~0,2 s → Decoder wiederverwenden, Byte-Vorabruf, Worker; für Profi-Scrubbing
  Proxys mit kurzem GOP (Aufgabe 14).
  Aufgabe 14 (Proxys: `vx-media::proxy` – H.264 MP4, ≤1920 px, GOP 15, keine B-Frames, ohne Ton, Drehung und
  HDR-Tonemapping eingerechnet, Intel QSV mit x264-Rückfall, Fortschritt über `-progress`, Abbruch beendet ffmpeg;
  Tauri `request_proxy` (Job kind "proxy", `tag` = Cache-Schlüssel); Frontend `src/engine/proxies.ts`:
  `needsProxy` (Container mp4/mov/m4v + Codec h264/hevc/vp9/av1, sonst Proxy), automatischer Rückfall auf Proxy,
  wenn das Original in der Vorschau scheitert; Badge an der Kachel, Hinweis im Player; Proxys nur für die Vorschau.
  Jobqueue hat jetzt `submit_tagged`. Gemessen: 4K-ProRes 6 s → Proxy in ~3 s).
  Aufgabe 15 (Waveforms, überarbeitet 2026-10-17: `vx-media::waveform` Format `.vxpk` v3 = Peak-Pyramide
  (64/256/…/65536 Samples pro Peak, Min/Max je Kanal in 16 bit), Cache `waveforms/<key>.v3.vxpk`.
  Daten/Rechnen `src/engine/waveforms.ts` (pickLevel, columnPeaks = pro Säule neu zusammenfassen, nie strecken;
  detectPeakMarkers → `WaveMarker[]`, auch für spätere Beat-Marker). Zeichnen `src/panels/timeline/AudioWaveform.tsx`
  (Säulen fester Breite 1 px + 1 px Lücke in Gerätepixeln, < 12 px/s Quellzeit 1-px-Linien; Verlauf, Grundlinie;
  Stand 2026-10-17 abends: siehe „Clip-Design“ unten – Raster 1 + 1 px, Höhe linear, Farbzonen statt Kappen;
  Canvas waagerecht und senkrecht auf Gerätepixel ausgerichtet; nur sichtbarer Ausschnitt), Anbindung `ClipWaveform.tsx`,
  Konstanten `waveform-style.ts`, Farben `--wave-*`. Skala: Standard linear (absolute Amplitude), umschaltbar dB. Lineal zeichnet nur sichtbare Striche. Gemessen mit 10-min-Audio: Scrollen und Zoomen
  konstant 60 fps, Zeichnen 0,2–0,4 ms).
  Aufgabe 28–30 (Export: Geometrie EINMAL in `vx-core::geometry::layer_quad`, Vorschau nutzt sie per WASM.
  `crates/vx-export`: `renderer.rs` wgpu 30 offscreen (Rgba8Unorm, gleiche Überblendung, Readback mit
  256-Byte-Zeilen), `decode.rs` ffmpeg je Clip (−ss vor −i, setpts/speed, fps-Filter = Sequenz-Takt, autorotate,
  HDR-Tonemapping, Decode-Größe ≤ 2× lange Sequenzkante), Ton per asetrate wie `playbackRate`; `export.rs`
  mischt Ton (Lautstärke inkl. Keyframes in 10-ms-Blöcken), rendert Bild für Bild über `resolve()`,
  kodiert QSV/x264 (BT.709 TV-Range, Keyframe alle 2 s, AAC 192k, faststart), atomar umbenennen, Abbruch
  räumt auf. Tauri `export_project` als Job (kind/tag "export"); Export-Dialog mit Qualität, Fortschritt,
  Restzeit, Abbruch, „Im Explorer zeigen“. Gemessen: 24-s-Projekt 1080×1920 in 9,3 s (Debug-Build), exakt
  720 Bilder; Bildinhalte = Vorschau).
- Bildrate wählbar (2026-10-17): Inspector, `setSequenceFrameRate` (commands/project.ts) rastet Clip-Grenzen und
  Marker auf das neue Raster ein (gleiche Grenzen → lückenlos, Ende nie über die Quelle), Undo exakt. Player zeigt
  bei 29,97/59,94 Drop-Frame-Timecode (`;`).
- PHASE 1 im Kern fertig. Offen aus Phase 1: Golden-Test Vorschau↔Export (Pixelvergleich); Release-App vollständig testen (Vorschau, Export).
- Phase 2 freigegeben 2026-10-17: `docs/PLAN-phase2.md` (Entscheidungen dort in Abschnitt 2) – Meilensteine
  M1 Design-System/Bausteine/Style-Guide · M2 Command-Registry + editierbare Shortcuts (Profile, Konflikte) ·
  M3 Timeline-Grundfunktionen (Werkzeuge, Marker, Schalter, Links/Rechts löschen, Kopieren/Einfügen) ·
  M4 Parameter/Keyframes/Easing + Video/Audio-Eigenschaften + Spiegeln/Drehen/Zuschneiden + Player-Interaktion ·
  M5 Geschwindigkeit + Speed Ramp + Einfrieren + Umkehren · M6 gemeinsame Effekt-Laufzeit (WGSL Vorschau=Export,
  Golden-Tests) + Farbe (Einfach/HSL/Kurven/Farbrad/Presets/LUT/Anpassungsclip) · M7 Masken · M8 Cover, Loudness,
  Animationen, Platzhalter-Tabs · M9 KI (Phase 3/4). Danach: Text, Übergänge.
  Vor Effekten/Übergängen/LUTs/Vorlagen: mit dem Nutzer Quellen klären (er kann Material liefern).
- M1 Schritte 1.1–1.7 erledigt (Tokens v2, Inter, Bausteine in `src/ui/`, Style-Guide, Menüs/Dialog/Toasts, Layout).
- Aktuell: **UI-Redesign „CapCut-Gefühl“** (Plan `docs/PLAN-phase2.md` Abschnitt 11, Messungen
  `docs/ui-reference/MEASUREMENTS.md`, Skripte `scripts/ui-measure/`) – freigegeben (Akzent Blau, Ton im Clip, 74-px-Clips, alle Werkzeuge sichtbar). Danach M2.
  R1–R3a erledigt. R3b erledigt (2026-10-17): Schema 2 – Audioclip `embedded` (deckungsgleich zum verknüpften Video,
  Validierung `EmbeddedAudioNotAligned`, Migration v1→v2 bettet deckungsgleichen verknüpften Ton ein); Einfügen eines
  Videos bettet den Ton ein. `src/panels/timeline/ClipView.tsx`: Kopf 17 (Name-/Dauer-Chips, Tempo bei Auswahl) ·
  Bilder 40 · Tonstreifen 15; Spuren nur mit eingebettetem Ton werden nicht gezeichnet. Kontextmenü „Audio
  extrahieren/wiederherstellen“ (`extractAudio`/`restoreAudio`). Eingebetteter Ton begrenzt beim Trimmen nicht und
  weicht bei Überlappung zuerst aus (`resolveOverlaps`). Taste dafür offen: Strg+Umschalt+S ist „Speichern unter“ → M2.
  Mono-Ton (2026-10-17, Nutzerentscheidung): Dual-Mono mit vollem Pegel statt −3 dB (`vx_media::audio::stereo_filter`,
  gleich in Vorschau-WAV und Export-Decode; Cache-Stand `AUDIO_CACHE_REV` = r2 in `media_jobs.rs`).
  R3c erledigt (2026-10-17): Bildstreifen `vx-media::filmstrip` – ein ffmpeg-Lauf je Video → Sprite-JPEG (Raster
  30 Spalten, Kachel 80 px hoch, Breite nach Seitenverhältnis) + JSON-Raster (`count` = von `showinfo` gezählte
  Bilder, `tile` füllt am Ende schwarz auf). Stufen: grob (nur Keyframes, ≤ 60 Bilder) → fein (1 Bild/s, ≤ 1200).
  Tauri `request_filmstrip` (kind "filmstrip", Cache `filmstrips/<key>-<c|f><Kachelbreite>.jpg`, Abbruch bei
  Projektwechsel). Frontend `src/engine/filmstrips.ts` (`layoutTiles`: feste Kachelbreite ab Clip-Anfang, Bild zur
  Quellzeit der linken Kante, letzte Kachel abgeschnitten), Zeichnen `ClipFilmstrip.tsx` (nur sichtbarer Ausschnitt,
  Gerätepixel), gemeinsamer Hook `use-visible-span.ts`. Gemessen: 10-min-Clip grob 2,3 s / fein 7 s, Scrollen 60 fps
  (max. 17,4 ms), Zoomen p95 17 ms. Offen: feinere Bilder bei starkem Zoom (heute wiederholt sich 1 Bild/s).
  R4 erledigt (2026-10-17, in 5 Teilschritten): Einrasten `snapping.ts` (Kanten, Kopf, Marker, volle Sekunden ab
  32 px/s; 8 px; Alt = frei) mit Hilfslinie, Trim-Tooltip, Player zeigt die Trim-Kante (`usePlayerPreview` in
  `editor/transport.ts`: gerechneter, nicht übernommener Projektstand); Auto-Scroll am Rand (`ui/edge-auto-scroll.ts`,
  für Verschieben/Trimmen/Medien-Drop/Lineal), Hand = Mitteltaste; weiches Zoomen (100 ms, log, Ziel addiert sich),
  Strg +/−, Umschalt+Z, Seitenwechsel beim Abspielen; Skimming (S) über denselben Player-Weg; Clips gleiten 120 ms
  an neue Plätze (`use-slide-on-move.ts`, FLIP). Scrollposition steht im View-Store (`scrollLeft/viewWidth`), sichtbare
  Ausschnitte werden daraus gerechnet (ein Durchgang pro Zoom-Schritt). Gemessen: Ziehen 60 fps (p95 16,9 ms,
  Eingabe 0,5 ms), Zoomen Median 60 fps, p95 21–25 ms. Offen: Leertaste als Hand (Halte-Geste, M2), Ton beim Skimmen,
  Zoom-p95 (Canvas nicht bei jedem Zwischenschritt neu anlegen).
  Clip-Design exakt nach `docs/ui-reference/timeline-ziel.png` (2026-10-17): Videoclip = Kopf 17 + Bilder 40 + Tonband 16
  = 73 px (ohne Ton 57 + 1 px Rand), oben 1 px zur Spurkante, Radius 4, `#004d52`; Spurband `#292929`, Fläche `#262626`.
  Bildstreifen-Kacheln immer 50 × 40 (Sprite 100 × 80, 5:4, mittig zugeschnitten; Cache `…-c100v2.jpg`).
  Tonband: Balken 1 px + 1 px Lücke bei jedem Zoom, Höhe = absolute Amplitude (linear, keine Normalisierung,
  Stille = nichts), Farbzonen `barSegments`: Zeilen ab ⌈0,85·Band⌉ orange, ab ⌈0,93·Band⌉ rot (keine lokalen
  Maxima/Kappen mehr); Hilfslinie auf halber Höhe (8/24/12 % Weiß). Bildzone in jedem Zustand pixelgleich
  (keine Griffstriche, keine Transparenz beim Ziehen). Vergleich `progress/07-clip-ziel-vergleich.png`.
  R5 erledigt (2026-10-17): R5a „Einzelheiten“ ohne Auswahl (`ProjectDetails.tsx`: Kopfband 41 px, Liste 139 px/32 px,
  Fußleiste 36 px mit „Ändern“ → Dialog Format/Bildrate). R5b Clip-Inspector (`ClipInspector.tsx`): Reiter Video/Audio/
  Geschw./Animation/Anpassen, Segment Einfach (Maske deaktiviert), Abschnitte Verwandeln (Größe, Position, Drehen,
  Ausrichten deaktiviert) und Mischung (Checkbox = `effect.enabled`), Audio: Lautstärke dB; Abschnittskopf 54 px,
  Zeilen 38 px. Feste Werte sind schon bearbeitbar (`commands/params.ts`: `setClipParams` mit Gesten-`mergeKey`,
  `setEffectEnabled`; animierte Parameter bleiben unangetastet) – vorgezogener Teil aus M4. Offen bis M4: Keyframe-
  Raute, Einheitliche Skalierung aus, Ausrichten, Ein-/Ausblenden; Reiter Geschw. (M5), Animation (M8), Anpassen (M6).
  R6a–c erledigt (2026-10-18): Asset-Browser (Kategorieleiste 41 px, Navigation mit Gruppen-Pille, Import-Knopf +
  Namenssuche, Kacheln 120 × 80, Leerzustand als große Importfläche), Player-Leiste (eigenes Titelband `.panel-bar`,
  Timecode „aktuell | gesamt“, Schilder Voll/Format), Startseite (Navigation, Banner „Neues Projekt“ + Formatwahl,
  Projekt-Kacheln 124 × 124 mit Vorschaubild, Format, „Größe | Dauer“, Suche). `recent.json`-Einträge haben optional
  `RecentInfo` (thumbnail, duration, mediaSize, aspect), geschrieben beim Öffnen/Speichern (`editor/recent-info.ts`).
  R6d erledigt: Toasts nach Vorlage (App-Zeile „VX“ + ×, Titel 15 px mit Statussymbol, Text, Knöpfe rechts, kein
  Farbstreifen); `remindKey` → „Nicht mehr erinnern“ (abgeschaltete Schlüssel in localStorage `vx.toasts.muted`),
  erster Einsatz: Hinweis beim Erzeugen eines Proxys (`proxy-created`, nur wenn nicht aus dem Cache).
  R7 erledigt (Akzent nur an Zuständen, Größen-Tokens, Checkliste `docs/ui-reference/R7-CHECKLIST.md`).
  M2 erledigt (2026-10-18): `src/app/commands/` – Registry (`registry.execute(id, focus)`), Keymap (`normalizeChord`,
  `chordFromEvent`, Kontexte, Konflikte; `global` kollidiert mit allen), `builtin.ts` = alle Aktionen als Befehle
  (Titel `cmd.*` de/en, Test: keine Konflikte im Standard). Einzige Tastenzentrale `useShortcuts` (Fokusbereich =
  zuletzt angeklicktes Panel, Player/Inspector fallen auf Timeline zurück); Menüs `commandEntry`, Knöpfe
  `CommandButton`/`useCommand`. Tastenprofile `profiles.ts` (nur Abweichungen, Standard schreibgeschützt,
  Export/Import) in `%APPDATA%/dev.vx.editor/shortcuts.json` (Rust atomar + `.bak`), Laden beim Start mit
  Konflikt-Hinweis. Dialog „Kurzbefehle“ (`ShortcutsDialog.tsx`, Strg+Alt+K, Menü): Reiter, Suche nach Name/Taste,
  Aufnahme (Esc bricht ab), Konflikt Tauschen/Überschreiben, erste Änderung kopiert „Standard“, Speichern erst bei
  Änderung. Speichern unter = Strg+Alt+S, Audio extrahieren = Strg+Umschalt+S. UI-Test ohne Nutzerfenster: eigener
  Headless-Edge (`--remote-debugging-port`, eigenes Profil) gegen `localhost:1420` – Tauri-Aufrufe schlagen dort fehl,
  Oberfläche und Tasten lassen sich aber prüfen. Offen: Leertaste als Hand (Halte-Belegung), Mausrad-/Klick-Belegungen
  editierbar machen.
  M3 erledigt (2026-10-18, Timeline-Grundfunktionen): Werkzeuge Auswählen (A) / Teilen (B, Umschalter; schneidet
  stufenlos an der Maus – Nutzerwunsch –, rastet nur am Abspielkopf ein; Linie 1 px gestrichelt `--blade-line`, mit
  Skimming durchgezogen und über dem Clip ausgespart), Q/W (links/rechts löschen, rippelnd), Strg+Umschalt+B (alle
  trennen), `[`/`]` (links/rechts auswählen); V (Clip deaktivieren), `~` (Verknüpfen: aus = extrahierter Ton
  unabhängig; eingebetteter Ton bleibt immer am Video, `partners(…, linked)`); Marker: **Schema 3** (Farbe 8 Tokens,
  Notiz, Clip-Marker in Quellzeit bzw. ab Clipanfang ohne Quelle), M setzt/entfernt (auf ausgewählten Clips unter dem
  Kopf, sonst Sequenz), Alt+M neue Farbe, Umschalt+M / Strg+Umschalt+M springen, Fähnchen im Lineal und Dreiecke im
  Clip (Klick, Doppelklick = Liste, Rechtsklick-Menü), Marker-Dialog (`MarkerDialog.tsx`); Strg+C/X/V
  (`editor/clipboard.ts`, App-Zwischenablage mit Medien; magnetisch an der nächsten Grenze mit Ripple, sonst
  freie/neue Spur, alle IDs neu); Spurkopf: Sperren/Ausblenden/Stumm als Befehle (`track.*`, Ziel
  `useUi.targetTrack`), Stumm an Videospur = eingebetteter Ton stumm (`vx_core::resolve::audio_muted`, TS
  `audioMuted`), „…“-Menü (umbenennen, hinzufügen, löschen; Hauptspur nicht löschbar); leere Spuren werden gezeichnet
  und von der nächsten Clip-Bearbeitung entfernt (`normalize`); Kontextmenüs für freie Fläche, Spurkopf, Lineal, Clip.
  UI-Tests: eigener Headless-Edge gegen `localhost:1420` mit Platzhalter-Medien (Projekt per `__vx` + dynamischem
  Import der Befehle). Achtung: Vite erwischt beim Schreiben manchmal einen leeren Dateistand (Modul ohne Export) –
  Datei erneut speichern (`touch`).
  M4 erledigt (2026-10-19, Parameter/Keyframes/Video/Audio): Effekt-Manifeste `effects/core.*/manifest.json`
  (`vx_core::effects`, build.rs bindet jeden Ordner ein; TS `engine/effects.ts` per import.meta.glob), generischer
  `ParamRow` (Slider/Feld/Drehrad/X-Y aus dem Manifest), **Effekt-Migration beim Laden** (`effects::upgrade_effects`:
  neue Parameter mit Standard, kein neues Projektschema; transform v3, volume v2). Keyframes: Raute ‹◇› je Parameter
  und Abschnitt, Werte am Kopf über WASM `evaluateParam` (= `resolve::evaluate`), Easing-Presets per Rechtsklick,
  Rauten auf den Clips (ziehen, Kurve, löschen; Alt+K, Umschalt+Alt+K, Umschalt+Klick). Transform: Größe X/Y
  (einheitlich schaltbar), Spiegeln (UV in Anzeigerichtung), Drehen 90°, Ausrichten, Zuschneiden (Ecken+UV gekürzt,
  Rest bleibt stehen) – alles in `geometry::layer_quad`, gleich in Vorschau und Export. Player: Rahmen
  (`TransformOverlay`: ziehen/skalieren/drehen, Einrasten Mitte/Ränder mit Hilfslinien, Strg frei, Klick wählt Ebene),
  Zuschneiden-Modus, Zoom (Alt++/−, Alt+Umschalt+Z), Vollbild (Strg+Umschalt+F, Tauri-Fenster). Audio: Pegelregel
  EINMAL in `vx_core::audio::clip_gain` (Lautstärke-Keyframes × Ein-/Ausblenden, Sinus-Kurve), Export nutzt sie,
  Wiedergabe holt per WASM `clipGainCurve` eine 10-ms-Kurve (`setValueCurveAtTime`). WASM-Neubau darf ohne
  Rückfrage passieren (Nutzerfreigabe).
  M5.1–M5.2 erledigt (2026-10-19, Geschwindigkeit): festes Tempo 0,1–100× (`setClipSpeed`, Reiter „Geschw.“),
  Tonhöhe beibehalten (rubberband, `vx_media::audio::tempo_filter`). Speed Ramp = **Schema 4**:
  `TimeMap::Curve { points: SpeedPoint{id, x 0…1 = Anteil der Quellstrecke, speed 0,1–10, mode smooth|linear|hold},
basePresetId?, frameBlend (Mischen deaktiviert bis M6), sourceSpan? }`. Rechnung EINMAL in `vx_core::timemap`
  (PCHIP im log10-Raum, kumulative Tabelle 2048 Schritte, `Mapper`), TS-Port `editor/timemap.ts` mit identischen
  Testwerten; WASM-`resolve()` = TS im Browser geprüft (0 Flicks Abweichung). `sourceSpan` wird gespeichert: Länge
  auf ganze Bilder gerundet, Kurve darauf gestaucht – sonst schrumpft die Quelle mit jeder Bearbeitung. Trimmen
  skaliert die Kurve, Teilen gibt jeder Hälfte ihren Teil (`splitCurve`). Export: Quelle im eigenen Takt decodieren,
  Bild über `resolve()`-Quellzeit wählen; Ton `asendcmd`+`rubberband` (`tempo_commands`), Vorschau-Ton
  `request_curve_audio`. Vorlagen `presets/speed-curves.json` (Benutzerdefiniert, Welle, Doppelwelle, Zeitlupen-Senke,
  Sprung, Rampe runter/hoch; Formen aus `features/geschwindigkeitskurven.png`), Raster `SpeedPresetGrid` (77-px-Kacheln,
  Mini-Graph = `speed-graph.ts` wie Editor), eigene Vorlagen in `%APPDATA%/dev.vx.editor/speed-presets.json`
  (`user-speed-presets.ts`, Kontextmenü, Import/Export). Editor `SpeedCurveEditor.tsx`: Dauer Original → neu, Graph
  10×…0,1×, Punkte ziehen (3 px Schwelle, Umschalt Achse, Strg Raster, Alt frei, rastet auf 1× und Kopf), Geisterpunkt,
  Doppelklick, Kontextmenü (Übergang), Scrubben, +/−. Befehle `speed.*` (Kontext Inspector: Entf, ↑/↓, Umschalt+↑/↓,
  Alt+←/→); Tastenzentrale fällt auf die Timeline zurück, wenn der Inspector-Befehl gerade nicht möglich ist.
  Bildstreifen/Tonlinie folgen der Kurve (`mapTime`).
  M5.3 erledigt (2026-10-19, Einfrieren): **Schema 5** – `TimeMap::Freeze` (Quelle bleibt `sourceIn`, Tempo 0, nur
  Videostream; Migration v4→v5 ohne Datenänderung). Befehl `clip.freezeFrame` (Werkzeugleiste, Clip-Kontextmenü,
  Taste frei belegbar): teilt den Videoclip samt Ton am Kopf, fügt 3 s Standbild ohne Ton ein, Ripple über alle Spuren,
  ein Undo-Schritt (`freezeFrame`/`freezeTarget` in commands/clips.ts). Standbild beliebig trimmbar, kein Tempo
  (Inspector-Hinweis), Schild „Standbild“ im Clip. Export decodiert ein Bild und hält es, Ton still.
  M5.4 erledigt (2026-10-19, Umkehren): **Schema 6** – `MediaClip.reversed` (fehlt = vorwärts). EINE Rechnung
  `vx_core::timemap::clip_source_at`/`clip_speed_at` (TS `clipSourceAt`/`clipLocalAt`): Quelle = Ende − Vorwärtsweg
  − 1 Flick; Tempo/Kurve gelten in Abspielrichtung, Keyframes/Marker bleiben am Inhalt. Teilen/Trimmen: bei
  umgekehrten Clips tauschen Quellanfang und -ende die Rollen. Befehl `clip.reverse` (Werkzeugleiste mit Zustand,
  Kontextmenü; Ton/Partner kehren mit um), Schild „Umgekehrt“. Vorschau: Scrubben wie immer, Wiedergabe über
  `VideoSource.reverseFrame` (GOP ganz decodieren, als eigene ≤ 1280-px-Bilder halten, vorige GOP parallel; gemessen
  120/120 Bilder richtig, nach Kaltstart p95 0,1 ms). Export: `ReversedFrames` decodiert Blöcke (≤ 256 MB RGBA)
  vom Ende her; Ton vorwärts decodiert, in Rust umgedreht, dann Tempo (`filter_samples`); Vorschau-Ton über
  `request_curve_audio` (Clip-Ton). Echter Export-Test (Bild und Ton rückwärts).
  M5 fertig. Offen: Zwischenbilder „Mischen“ (M6). Nächster Meilenstein: M6 (Effekt-Laufzeit + Farbe).
  M6.1 erledigt (2026-10-19): gemeinsame Render-Laufzeit `shaders/` (common/input/compose.wgsl), Vorschau lädt per
  `?raw`, Export per `include_str!`; nur ein Vorspann je Plattform. Je Ebene Eingang → lineares Rec.709 Float16 →
  Zusammensetzen (Überblendung in codierten Werten) → Ausgabe; 8-bit-Ausgabe gedithert (gleich in beiden). Export
  decodiert 16 bit (`rgba64le`) nur bei > 8 bit/HDR (`decode::deep_source`), Renderer kann 16 bit ausgeben
  (`OutputDepth::Sixteen`, für späteren 10-bit-/ProRes-Export). Exportdauer unverändert.
  M6.2 erledigt: `npm run golden` (nicht in check: braucht GPU + Browser) – Szenen `tests/golden/scenes.json`,
  Referenz `crates/vx-export/examples/golden.rs`, Vorschau `src/dev/golden.ts` über `tests/golden/golden.html`
  im eigenen Headless-Edge (nutzt laufenden Vite :1420, sonst eigenen :1431). Stand: alle Szenen max. 1 Stufe.
  M6.3 erledigt: Effekt-Kette (Manifest `shader`/`passes`, Vertrag `shaders/effect.wgsl`, Packen in
  `vx_core::effects::pack_uniforms`, `resolve()` → `VideoLayer.effects`, neutrale entfallen; Export `run_effect`,
  Vorschau `runEffects`, gleiche Bindungen). `core.adjust` (Einfach: Farbe/Helligkeit/Effekte, 15 Regler, Pässe
  Weichzeichnen h/v + Anpassen). Reiter „Anpassen“ mit Segmenten (HSL/Kurven/Farbrad folgen, Maske M7); der Effekt
  wird bei der ersten Änderung angelegt (`findEffect(create)`). Zufall nur per Ganzzahl-Hash (PCG) – Gleitkomma-Hash
  wich zwischen GPUs ab. Golden inkl. Anpassen: max. 1 Stufe.
  M6.4 erledigt: HSL `core.hsl` (8 Bereiche × Farbton/Sättigung/Helligkeit, Gewichte stückweise linear zwischen
  Bereichsmitten, Graues unberührt). Effekt-Reihenfolge fest über Manifest `order` (Anpassen 10, Farbräder 20,
  Kurven 30, HSL 40, LUT 50). Segment HSL mit Farbpunkten (`editor/hsl.ts`), Verläufe aus `--hsl-*`-Tokens,
  Checkbox = Effekt an/aus. Pipette = Befehl `color.pipette` (Esc bricht ab), Klick im Player liest den Bildpunkt
  (`PipetteOverlay`) und wählt den Bereich. Achtung Vitest: `node_modules/.vitest-cache` merkt nicht, wenn ein
  `import.meta.glob` neue Treffer bekommt (neuer Effekt-Ordner) – dann Ordner löschen.
  M6.5 erledigt: **Schema 7** – `ParamValue::Points` (Punktliste) + `ParamType::Points`. Kurven `core.curves`
  (Leuchtkraft, R, G, B; Reihenfolge 30): Spline EINMAL in `vx_core::curves` (monoton kubisch, 64 Stützstellen beim
  Packen, Effektspeicher jetzt 256 Werte), Shader interpoliert nur linear; TS-Spiegel `editor/tone-curve.ts` nur
  zum Zeichnen (gleiche Testwerte). Segment Kurven: „Alle“ = Effekt an/aus, je Kanal Zeile mit Pipette und
  Zurücksetzen, `ToneCurveEditor` (Klick setzt Punkt und zieht, Doppelklick/Herausziehen entfernt, eine Geste = ein
  Undo-Schritt). Pipette hat jetzt ein Ziel (`PipetteTarget`, `PipetteButton`): HSL-Bereich oder Kurvenpunkt beim
  Tonwert des angeklickten Bildpunkts (`editor/color-actions.ts`).
  M6.6 erledigt: Farbräder `core.wheels` (Reihenfolge 20): Intensität + Schatten/Mitten/Lichter/Offset als
  `color` [R, G, B, Helligkeit] = Lift/Gamma/Gain/Offset in Rec.709-Werten. Baustein `ColorWheel` (Puck =
  ausgewogene Farbverschiebung, `editor/wheels.ts`; Helligkeitsbalken; R/G/B-Felder; Doppelklick = zurück),
  Farbkreis-Token `--wheel-hues`. Modus „Log“ der Vorlage bewusst weggelassen (nur Primär).
  M6.7 erledigt: LUT `core.lut` (Reihenfolge 50, Manifest `resource: "lut"` → `LayerEffect.resource`). EIN
  `.cube`-Parser `vx_core::lut` (1D/3D, DOMAIN) für Export, Vorschau (Tauri `read_lut` als Binärantwort) und
  Golden (WASM `parseCubeLut`). Effekt-Vertrag hat jetzt Bindung 5 (`lut`, 3D-Textur `rgba16float`) und 6
  (`lut_info`). Bibliothek `%APPDATA%/dev.vx.editor/luts/<BLAKE3>.cube` + `library.json` (`src-tauri/src/luts.rs`:
  import/list/remove/read); Projekt speichert nur die Kennung, fehlende Datei = Effekt entfällt (Anzeige „LUT fehlt“).
  Export bekommt den Ordner über `export_project_with(…, Resources)`. Keine LUTs mitgeliefert (Nutzerwunsch).
  Befehl `color.importLut`, Abschnitt LUT oben in Anpassen → Einfach.
  M6.8a erledigt: eigene Farb-Voreinstellungen (`editor/color-presets.ts` rein + Tests, Store
  `user-color-presets.ts`, Datei `color-presets.json` in der App-Konfiguration). „Als Voreinstellung speichern“ im
  Reiter Anpassen = Befehl `color.savePreset` (Werte am Kopf). Asset-Browser-Kategorie „Anpassen“ → „Deine“
  (`AdjustBrowser`): Klick ersetzt die Farbkorrektur der gewählten Clips (ein Undo-Schritt), Rechtsklick
  umbenennen/löschen. Gemeinsamer `NameDialog` (auch für Tempo-Vorlagen).
  M6.8b erledigt: Anpassungsclip = Generator-Clip `generatorId: "core.adjustment"` (kein neues Schema), Farbeffekte in
  `effects`, Deckkraft über `core.opacity`. `resolve()` → `RenderGraph.adjustments` (`below` = Ebenen darunter,
  Effekte zur Clip-Zeit, Deckkraft). Beide Renderer setzen abschnittsweise zusammen: Bild → linear
  (`shaders/frame.wgsl`) → Effekt-Kette → mit Deckkraft darüber. Befehl `timeline.addAdjustment` (Asset-Browser →
  Anpassen, 5 s am Kopf, oberste freie Videospur außer der Hauptspur, sonst neue), Timeline violett mit
  Ebenen-Symbol, eigener Inspector (Mischung + Anpassen). Golden „adjustment“: max. 1 Stufe.
  Test-Hinweis: eigener Vite für UI-Tests auf Port 1431 (nicht 1420), damit `tauri dev` des Nutzers frei bleibt.
  Anpassungsclip-Spur schmal (2026-10-20, Vorlage `anpassungsclips und abstände.png`): Spur nur mit Anpassungsclips
  = `track-row--compact` 24 px, Clip 23 px nur mit Namenszeile.
  LUT-Bibliothek (2026-10-20): `presets/LUTs/*.cube` (vom Nutzer geliefert) sind Tauri-Ressource `luts/` (Dev: Ordner im
  Repo), werden beim ersten Auflisten unter ihrem BLAKE3 in die Bibliothek kopiert (`bundled`, nicht entfernbar,
  Anzeigename ohne Quellen-Kürzel). Asset-Browser-Kategorie „Filter“ (`FilterBrowser.tsx`): quadratische Kacheln wie
  `luts preview ui.png`, Vorschau mit derselben WebGPU-Effekt-Laufzeit gerendert (`engine/lut-thumbs.ts`) auf festem
  Motiv – eigenes Motiv = Bild (jpg/png/webp) in `presets/LUTs/`, sonst `src/assets/lut-preview-default.jpg`. Klick =
  `setClipsLut` auf alle gewählten Clips (ein Undo-Schritt).
  Farbmanagement (2026-10-20, Profi, **Schema 8** `ProjectFile.colorManagement`, Standard aus): Befehl
  `color.toggleManagement` (Projektdetails, Inspector Anpassen). Aus = alles wie Rec.709, LUT als Look. An =
  Effekt `core.colorspace` (Reihenfolge 0, „Eingangsfarbraum“: S-Log3/S-Gamut3.Cine bzw. S-Gamut3, S-Log2, V-Log,
  C-Log3, Apple Log, F-Log2 → lineares Rec.709, Belichtung, Lichter weich abrollen oder für spätere Korrektur
  behalten; Formeln/Matrizen gegen colour-science 0.4.7 geprüft, Rendertest auf 1 %), Farbräder Modus Log
  (`core.wheels` v2: Verschiebung im Log-Raum je Tonbereich, Grenzen Schatten/Lichter), LUT „Anwenden als“
  Umrechnung vor der Korrektur (`core.lut` v2 `stage`). Steuerung EINMAL in `resolve::layer_effects(…, managed)`:
  ohne Farbmanagement entfallen Eingangsfarbraum, Log-Modus und LUT-Stelle (bleiben aber gespeichert).
  Auswahl-Parameter: Manifest `options` (Typ text, Shader bekommt den Index). Profil gilt für alle gewählten Clips
  (`setClipsParams`); Farb-Voreinstellungen enthalten den Eingangsfarbraum nie. Golden „log-grade“: max. 1 Stufe.
  Offen: Profil automatisch aus Sonys XML-Begleitdatei; Vorschau zeigt 10-bit-Log evtl. nur mit 8 bit (Export 16 bit).
  Nutzer-Rückmeldungen (2026-10-20): Trimm-Greifzonen 12 px (höchstens ein Drittel des Clips), eigener Zeiger
  `--cursor-trim` (⟨|⟩); Clips ohne Quelle (Anpassung, Text) wachsen in beide Richtungen; Anpassungsclips überdecken
  Nachbarn (die weichen aus), nie auf die Hauptspur, Griffstriche an Anfang/Ende. LUTs nur noch im Asset-Browser
  „LUTs“ (Seiten „VX Studio“ = mitgeliefert, „Deine“ = importiert, Import nur dort), Bedienteil der angewendeten LUT
  unten im LUT-Browser (`LutControls`), nicht mehr im Inspector. Player: Canvas-Breite und -Höhe aus `--player-ar`
  gerechnet (nie gestaucht), ungezoomt kein Scrollen; Dreh-Griff außen an der langen Seite (hochkant rechts, quer
  unten).
  M6.9 erledigt (Zwischenbilder „Mischen“ bei Speed Ramps): `resolve()` setzt bei Kurve + `frameBlend: blend` +
  Tempo < 1 (vorwärts) `VideoLayer.blend {nextTime, weight}` und rastet `sourceTime` auf Bild i (Raster ab
  `sourceIn` mit der Quellrate, wie der Export-Decoder). Beide Renderer: beide Bilder durch den Eingangs-Pass, dann
  `shaders/input_blend.wgsl` (Mischung linear). Export liest Bild i + 1 und hält i als Vorgänger
  (`ClipFrames::previous`); Vorschau pausiert über `frameAt`, beim Abspielen über den GOP-Speicher
  (`VideoSource.blendFrame`, ≤ 1280 px wie beim Umkehren). Befehl `setFrameBlend` (Inspector Geschw. → Kurve).
  Golden „frame-blend“ max. 0; echter Export-Test (rot→blau, 0,25×).
  M6 damit fertig (ohne mitgelieferte LUTs/Looks – Quellen klärt der Nutzer).
  M7.1 erledigt (2026-10-20, Masken): Abweichung vom Planentwurf – Masken sind KEIN eigenes Modellfeld, sondern
  je Maske eine Effekt-Instanz `core.mask` (kein neues Schema, Keyframes/Raute/Zurücksetzen wie überall). Formen
  Teilen/Filmstreifen/Kreis/Rechteck, Umkehren, Weiche Kante, Abgerundete Ecken, Kombination (Hinzufügen/Abziehen/
  Schnittmenge, ab der 2. Maske). `resolve::layer_effects` fasst alle aktiven Masken zu EINEM Pass zusammen
  (`effects::pack_masks`: Anzahl + je Maske 12 Werte, max. 8) – nacheinander geschnitten ließe sich „Hinzufügen“ nicht
  rechnen. Geometrie in Anteilen der Ebene in Anzeigerichtung (`info.w` = Drehung des Inhalts; Vorschau ohne Proxy
  = Quell-Drehung, Export 0). Mehrere Instanzen eines Effekts: Bezug `core.mask#<instanzId>` (`effectRef`,
  `findEffectByRef`), den `setClipParams`/`KeyframeControl`/`ParamRow` verstehen. UI Video → Maske
  (`MaskSegment.tsx`: Chips mit „+“/×/Kontextmenü, Formkacheln, Text/Pinsel/Stift und Spurmaske deaktiviert),
  Befehle `commands/masks.ts`. Farb-Voreinstellungen lassen Masken stehen. Tests: Renderer (wgpu), Golden „mask“ max. 0.
  M7.2 erledigt: Griffe im Player (`MaskOverlay.tsx`, Rechnung `mask-math.ts` in Inhaltseinheiten x ∈ [0, aspect],
  y ∈ [0, 1] – folgt Größe, Drehung und Spiegeln der Ebene). Solange Video → Maske offen ist (`useUi.maskEdit`),
  ersetzt es den Ebenen-Rahmen: Ziehen im Bild verschiebt, Seiten-/Eckgriffe skalieren, runder Griff dreht
  (Umschalt 15°), Kreis-Griff zieht die weiche Kante; Linien (Teilen/Filmstreifen) enden am Bildrand.
  M7.3 erledigt: Anpassen → Maske = Farbkorrektur nur innerhalb der Maske. `core.mask` v2 hat `target` (clip |
  color; Effekt-Migration setzt „clip“). `layer_effects` merkt das Bild vor der ersten Korrektur (Reihenfolge ≥ 10,
  also nach Eingangsfarbraum/LUT-Umrechnung: `LayerEffect.snapshot = save`) und mischt nach der letzten Korrektur
  mit der Maske zurück (`use`, Shader-Kopf fx[1] = 1 → `mix(orig, src, m)`); ohne Korrektur entfällt die Farbmaske.
  Export `run_chain` hält das gemerkte Bild, Vorschau kopiert es (`copyTextureToTexture`, eigene Textur je Ebene).
  Golden-Szenen mit `"chain": true` laufen durch `layer_effects` (WASM `layerEffects`); „color-mask“ max. 1.
  Gleiche Bedienung wie Video → Maske (`MaskSegment target="color"`), auch für Anpassungsclips.
  M7.4 erledigt: Stift-Maske. `core.mask` v3: Form `pen` + Parameter `path` (Punktliste, je Knoten Anker/Griff
  davor/Griff danach im Maskenrahmen ±1 – Position, Drehen, Größe samt Keyframes wirken also auch auf den Pfad; der
  Pfad selbst ist nicht animierbar). Bezier → Polygon EINMAL in `vx_core::mask_path::flatten` (≤ 128 Ecken),
  `effects::pack_mask`/`pack_masks` legen die Polygone hinter die Masken (Wert 11 der Maske zeigt darauf); Shader
  `pen_distance` (Quilez `sdPolygon`). Effektspeicher dafür auf 1024 Werte (`array<vec4f, 256>`) vergrößert.
  Player: Ankerpunkte ziehen, Doppelklick auf die Kante fügt ein (gerade Kante → Ecke, sonst de Casteljau),
  Doppelklick auf einen Punkt = Ecke/rund, Alt+Ziehen zieht Griffe heraus, Griffe gespiegelt (Alt = Knick),
  Rechtsklick löscht (min. 3); nur ein Eck-Griff zum Skalieren. Ziehen erst ab 3 px (Klick = kein Undo-Schritt).
  Golden „pen-mask“ max. 1. Masken-Griffe auch für Anpassungsclips (`maskGeometry`: Fläche = ganzes Bild).
  Offen: Pfad frei zeichnen (Klick für Klick), Pinsel/Text-Masken,
  Tracking (Phase 4).
  M8.1 erledigt (2026-10-20, Lautstärke anpassen): `core.volume` v4 (`normalize`, `targetLufs`, `measuredLufs`,
  `measuredPeak`; −99 = ungemessen). Messung `vx_media::loudness::measure` (ffmpeg `ebur128`, genutzter Quellbereich,
  gleicher Weg nach Stereo wie Vorschau/Export) als Job `measure_loudness`. Pegelregel EINMAL in
  `vx_core::audio::normalize_gain_db` (Ziel − Messwert, ±24 dB, nie über −1 dBTP – kein Limiter) und in `clip_gain`
  eingerechnet (Export + Wiedergabe); Anzeige per WASM `normalizeGainDb`. Befehle `audio.normalizeLoudness`
  (misst alle gewählten Tonclips bzw. den Ton gewählter Videos, ein Undo-Schritt) und `audio.remeasureLoudness`;
  Abschnitt im Audio-Reiter mit Zielwert (−14/−16/−23/−24 LUFS) und Messwert. Offen: nach Trimmen nicht
  automatisch neu gemessen („neu messen“-Knopf); Globale Bearbeitungen (alle Clips).
  Inhalte-Plan `docs/PLAN-content.md` (2026-10-21): kleine Rechen-Inhalte in die App, große (Schriften = ganze
  Fontsource-DB über jsDelivr, SFX/Sticker = eigenes Repo `vx-content` über jsDelivr) bei Bedarf in den Cache.
  M8.2 erledigt (Animationen): 86 Vorlagen aus Animate.css (MIT) per `scripts/convert-animate-css.mjs` →
  `presets/animations/animate.json` (+ SOURCE.md, LICENSE); 3D/Skew ausgelassen. Effekt `core.animation`
  (neue Effekt-Art `animation`, kein Shader): `in`/`out`/`combo` + Dauer. Rechnung EINMAL in `vx_core::animation`
  (Spuren Deckkraft/Transform wie CSS, Easing, Drehpunkt über Verschiebung, Verschiebung in Ebenen-Anteilen bzw.
  Referenz-Pixeln einer 1080 px hohen Fläche), `resolve()` wendet sie in Clip-Zeit auf Transform/Deckkraft an
  (`geometry::fit_size` für die Ebenengröße). Reiter „Animation“ (`AnimationTab.tsx`): Ein/Aus/Kombi, Kacheln mit
  Vorschau beim Darüberfahren (Web Animations aus denselben Daten), Dauer; Kombi und Ein/Aus schließen sich aus,
  gilt für alle gewählten Videoclips. Timeline zeigt die Dauer als helle Fläche (`AnimationBands.tsx`).
  M8.3 erledigt (Cover): **Schema 9** `Sequence.cover` = `{kind: frame, t}` (Bild der Sequenz, mit allen Effekten) |
  `{kind: image, mediaId}` (Bilddatei, eingepasst); Validierung `InvalidCover`, Cover-Bild gilt im Pool als benutzt.
  EIN Renderweg `vx_export::cover` (`render_frame`: je Ebene nur das eine Quellbild decodieren, gleicher Renderer;
  `write_cover_jpeg`; `embed_cover` = ohne Neukodierung als `attached_pic` in die MP4). Export bettet es ein (Test
  prüft Strom + Bildinhalt). Tauri `render_cover` → `covers/<projektId>.jpg`; Frontend `cover-actions.ts`
  (`watchCover`: 800 ms nach Änderungen neu rendern, `useCoverImage`), Befehle `cover.fromPlayhead|fromFile|remove`,
  Cover-Feld vor der Hauptspur (`CoverField.tsx`, Menü + Bild), Projektkachel nutzt das Cover.
  Standbild exportieren (2026-10-21): Befehl `file.exportStill` (Strg+Umschalt+E, Menü) → PNG in Sequenzgröße über
  `vx_export::cover::write_still_png` (gleicher Renderweg wie Export/Cover), Tauri `export_still`.
  Globale Bearbeitungen (Einzelheiten ohne Auswahl): „Lautstärke aller Clips anpassen“ = Befehl `audio.normalizeAll`
  (misst alle Tonclips der Sequenz, ein Undo-Schritt). Asset-Leiste: Platzhalter Sticker, Untertitel, Vorlagen.
  Ü1 erledigt (Übergänge, Laufzeit): 102 Übergänge aus gl-transitions 1.76.1 (npm, MIT/BSD je Datei) per
  `scripts/import-gl-transitions.mjs` → `effects/gl.<name>/` (fertige WGSL des Pakets unverändert + Manifest mit
  `uniformLayout` und `source`; Lizenz `effects/gl-transitions-LICENSE.txt`). Ausgelassen: Texturen, nicht „match“,
  und 12, die per Gleitkomma-Hash in WebGPU ≠ wgpu rendern (Liste `DIFFERS`; Golden „transitions“ prüft JEDEN
  Übergang, alle max. ≤ 2). Effekt-Art `transition`. `resolve()`: aktiver Übergang einer Videospur → beide Clips als
  Ebenen (Vor-/Nachlauf über die Schnittkante: `extended_source`, festes Tempo weitergerechnet, sonst Rand gehalten,
  nie außerhalb der Datei) + `RenderGraph.transitions` (`TransitionLayer`: Clips, Uniform-Wörter aus
  `effects::pack_transition`, Fenster `transition_window` je Ausrichtung). Beide Renderer: Seiten einzeln als
  Vollbild, Übergangs-Pipeline (eigene Vertex-Stufe `shaders/transition_vs.wgsl`, UV unten links wie GLSL), Ergebnis
  → linear → über das Bild. Export-Decoder starten für den Vorlauf früher / laufen länger (`handles`). Vorschau:
  dieselbe Datei zweimal im Bild → eigene Quelle je Vorkommen. Echter Export-Test rot→blau (Mitte gemischt).
  Ü3 erledigt (Bedienung): `commands/transitions.ts` (`cuts`, `nearestCut`, `setTransition` (Standard 0,5 s, mittig),
  `applyTransitionToTrack`, `removeTransition`, `updateTransition`); `normalizeTransitions` läuft in
  `history.execute` nach JEDEM Befehl (Übergang gehört zur Schnittkante: wandert beim Teilen an den neuen Clip,
  entfällt ohne Kante, Dauer ≤ kürzerer Clip). Asset-Reiter „Übergänge“ (`TransitionBrowser.tsx`, Suche, Vorschau
  `engine/transition-thumbs.ts` mit derselben Laufzeit bei 45 %), Klick → Schnitt am gewählten Clip bzw. am Kopf.
  Timeline: Block auf dem Schnitt (`TransitionMarks.tsx`), Auswahl `useUi.selectedTransition` (schließt Clip-Auswahl
  aus), Entf entfernt. Inspector `TransitionInspector.tsx`: Dauer, Parameter aus dem Manifest, Quelle/Lizenz, Auf alle
  anwenden, Entfernen. Kachel auf einen Schnitt ziehen (`transition-drag.ts`, 40 px Fangbereich), Dauer am Rand des
  Blocks ziehen (mittig: 1 px = 2 px Dauer); Parameternamen deutsch über ein Wörterbuch im Importer.
  In der App gemessen (720p, Übergang zwischen zwei Stücken derselben Datei): 29/30 Übergangsbilder beim Abspielen,
  größter Hänger 81 ms; Vorwärmen öffnet die zweite Quelle derselben Datei schon vor dem Fenster. Offen: 4K60-HEVC
  zweimal gleichzeitig ist für die Wiedergabe zu schwer (Übergangsbilder fehlen) → Proxy mit kurzem GOP nutzen.
  T1 erledigt (Text, Laufzeit): Crate `vx-text` (cosmic-text 0.19 ohne Systemschriften: Shaping rustybuzz, Glyphen
  swash) rastert `vx_core::text::TextSpec` → RGBA 8 bit gerades Alpha: Füllung, Kontur über euklidische
  Distanztransformation, Schatten (Kastenfilter ×3), Hintergrund-Kasten mit Ecken. Mitgeliefert Inter 400/700
  latin+latin-ext (OFL, `crates/vx-text/fonts`). Text-Clip = Generator `core.text` (Manifest-Parameter, Größen in
  px einer 1080er-Fläche, keyframefähig). `resolve()`: `VideoLayer.kind = text` + `text`; `layer_quad` setzt Text 1:1
  (nicht eingepasst). Export: `vx_export::text::TextCache`; Vorschau: WASM `textRasterize` (Cache) als `RasterImage`
  über eigenen Eingangs-Pass (`rgba8unorm` + `textureLoad`) – NICHT als VideoFrame (Browser behandelt Alpha anders).
  WASM wächst auf 3,3 MB. Golden „text“ max. 0, echter Export-Test.
  T3 erledigt (Text-Bedienung): Asset-Browser „Text“ (`TextBrowser.tsx`) mit Vorlagen `presets/text-styles.json`
  (eigenes Design, Vorschau per WASM `textRasterizeParams` = derselbe Rasterer); Befehl `timeline.addText` (3 s am
  Kopf, oberste freie Videospur außer der Hauptspur). Regeln für quelllose Clips gemeinsam: `isSourceless` (Anpassung
  - Text: frei trimmbar, nie Hauptspur, überdecken Nachbarn, schmale Spur). Text-Inspector (`TextInspector.tsx`:
    Reiter Text/Video/Animation; Inhalt, Schrift, Stärke, Kursiv, Ausrichtung, Größe, Farbe, Abstände, Kontur,
    Schatten, Hintergrund) über `setGeneratorParams` (Keyframes wie Effekte); Farbfeld `ui/ColorField.tsx` für
    `color`-Parameter in `ParamRow`. Player-Rahmen für Text: `layerGeometry` nimmt die Rastergröße (WASM `textSpec`
  - `textSize`). Schriftliste `engine/fonts.ts` (bisher nur Inter; Fontsource folgt in T2).
    T2 erledigt (Schriften-Datenbank): `src-tauri/src/fonts.rs` – Fontsource-Katalog (~2100 Schriften, nur freie
    Lizenzen + latin) als `%APPDATA%/dev.vx.editor/fonts/catalog.json` (eine Woche gültig, offline letzte Kopie);
    Schnitte bei Bedarf (latin + latin-ext TTF, nächste Stärke wie CSS) von jsDelivr, Version über `meta.json`
    (`npmVersion`) festgehalten; HTTP mit `ureq` + native-tls (Windows-Zertifikate). Vorschau: `engine/fonts.ts`
    (`ensureFontVariant` → `read_font` → WASM `textAddFont`, danach neu rastern); Export/Standbild/Titelbild laden
    alle benutzten Schnitte vorher (`fonts::prepare`, Fehler → Ersatzschnitt) und lesen `Resources.font_dir`.
    vx-text gibt jedem Zeichensatz-Teil eine eigene interne Familie und wählt den Teil je Zeichen selbst (sonst nimmt
    cosmic-text fehlende Zeichen aus irgendeiner Schrift, z. B. Inter). Schriftauswahl `FontPicker.tsx` mit Suche,
    Projekt-Schriften oben. Netz-Test: `cargo test -p vx fonts -- --ignored`.
    F1 erledigt (Bildeffekte, eigene Shader): 14 Effekte `effects/fx.*` (Weichzeichnen, Farbversatz, Glitch, VHS,
    Alter Film, Wackeln, Zoom-Puls, Verpixeln, Spiegeln, Kaleidoskop, Blitz, Raster, Lichteinfall, Zoom-Unschärfe),
    erzeugt von `scripts/gen-fx-effects.py` (Quelle der Wahrheit – dort ändern, dann neu erzeugen). Manifest neu:
    `category` (Browser-Gruppe), `defaultsActive` (wirkt schon mit Standardwerten). Effekt-Clip = Generator `core.fx`
    (kein neues Schema), gerechnet wie ein Anpassungsclip (`RenderGraph.adjustments`, Zeit ab Clipanfang = `info.z`).
    Asset-Browser „Effekte“ (`FxBrowser.tsx`, Vorschau `engine/fx-thumbs.ts`, beim Überfahren 12 Bilder animiert):
    Klick = Effekt-Clip am Kopf bzw. Effekt der gewählten Effekt-Clips ersetzen (`fx-actions.ts`). Inspector
    `FxInspector.tsx`. Golden je Effekt (`fx-*`, Szenen mit `time`): max. 1 Stufe (Kaleidoskop 1 Bildpunkt 3).
    F2 erledigt: Effekte direkt auf Clips – Kachel auf einen Video-/Bildclip ziehen (`fx-drag.ts`, Klick bleibt
    Effekt-Clip), Befehle `addClipEffect`/`removeClipEffect` (`commands/fx.ts`, je Clip eigene Instanz, mehrere
    möglich, Bezug `effectRef`), Inspector Video → Segment „Effekte“ (`ClipEffects`), Sternsymbol am Clip. Shader
    rechnen in Anzeigerichtung (`duv`/`fx_sample`/`dsize` im Vorspann des Generators): Vorschau bekommt Originale
    ungedreht (`info.w` = Drehung), der Export schon gedreht (ffmpeg, `info.w` = 0). Golden `fx-clip-rotated`
    (Quelle 90° gedreht; Rust-Harness dreht das Muster vorab wie der Decoder): max. 1 Stufe. Zellgrößen mit
    „krummen“ Faktoren, damit Zellgrenzen nie genau auf Bildpunkt-Mitten fallen.
    S1 erledigt (Sticker/Emojis): Generator `core.sticker` (Parameter `sticker` = Dateikennung, `size` px einer 1080er
    Fläche, keyframefähig); `resolve()` → `VideoLayer.kind = sticker` + `sticker: StickerSpec`, 1:1 wie Text.
    Rasterer EINMAL `vx_text::svg::rasterize_svg` (resvg 0.48 ohne Text, gerades Alpha); Export über den
    Raster-Cache `vx_export::text::TextCache` (`image(layer)`, Ordner `Resources.sticker_dir`), Vorschau WASM
    `stickerAdd`/`stickerRasterize` (WASM jetzt ~4,3 MB). Quellen: Noto Emoji v2.051 (Apache-2.0, Flaggen gemeinfrei,
    jsDelivr `gh/googlefonts/noto-emoji` – neuere Tags liefert jsDelivr nicht) und emojibase-data 18 (MIT, deutsche
    Namen/Begriffe), `src-tauri/src/stickers.rs` (Liste + SVG in `%APPDATA%/dev.vx.editor/stickers/`, vor Export
    `stickers::prepare`). Browser `StickerBrowser.tsx` (Gruppen, Suche, Kacheln direkt vom CDN), Klick = Sticker-Clip
    am Kopf bzw. Motiv des gewählten Stickers tauschen; `StickerInspector.tsx`. Golden „sticker“ (eigene
    `tests/golden/stickers/test.svg`): max. 1 Stufe. Netz-Test: `cargo test -p vx stickers -- --ignored`.
    Nutzer-Rückmeldungen (2026-10-21): Effekt-Klick mit gewählten Video-/Bildclips legt den Effekt auf diese Clips
    (nur ihr Bild, nicht das ganze Format; nicht doppelt), ohne Auswahl = Effekt-Clip (`fx-actions.ts`). Raster in
    den Asset-Browsern scrollen selbst. Kategorieleiste = `ui/ScrollRow.tsx` (Pfeile links/rechts nur bei
    verborgenem Inhalt, Mausrad waagerecht).
    Auswahlrahmen (2026-10-21): `ui/marquee.ts` (`startMarquee`: Rahmen als Kind des Containers, Treffer über
    Element-Rechtecke, ab 4 px). Timeline: Klick ins Leere setzt den Kopf, Ziehen = Rahmen (Kopf springt zurück,
    Partner über `withLinked`, Auto-Scroll am Rand), Strg/Umschalt erweitert. Medienpool: Ziehen auf freier Fläche.
    Anpassungs-/Effekt-Clips nur auf Medien (2026-10-21, Nutzerwunsch): Zusammensetzen löscht mit Alpha 0, Alpha =
    Deckung durch Medien (Ausgabe setzt 1); `frame.wgsl` behält Alpha; nach der Kette `shaders/coverage.wgsl` (Farbe
    der Kette, Deckung von davor) – leere Formatflächen bleiben unberührt, auch bei verschiebenden Effekten. Golden
    „adjustment-coverage“ max. 1.
    SFX (2026-10-21): eigenes öffentliches Repo `AurelWidmaier/vx-content` (Nutzerfreigabe), Tag `v1`, über jsDelivr –
    606 Kenney-Sounds (CC0, OGG, je Paket `License.txt`), `sfx/catalog.json` (Kennung, Datei, Name, Kategorie, Dauer),
    gebaut mit `scripts/build_sfx.py` dort. Neue Inhalte = neuer Tag (nie einen Tag ändern). App:
    `src-tauri/src/sfx.rs` (Liste + Datei nach `%APPDATA%/dev.vx.editor/sfx/<id>/<Name>.ogg`, nur Kennungen aus der
    Liste), Asset-Reiter „Audio“ (`SfxBrowser.tsx`: Kategorien, Suche, Vorhören vom CDN, „+“ = laden, normal
    importieren, Tonclip am Kopf). Netz-Test: `cargo test -p vx sfx -- --ignored`.
    U1 erledigt (Untertitel ohne KI): Parser `editor/srt.ts` (SRT + WebVTT, Auszeichnungen fallen weg, `toSrt`),
    Befehl `insertSubtitles` (`commands/subtitles.ts`: Text-Clips im Stil „Untertitel“ unten bei +33 % der Höhe, auf
    ganze Bilder, Überlappung gekürzt, vorhandene freie Spur „Untertitel“ wird weiterbenutzt, ein Undo-Schritt),
    `subtitleCues` (alle sichtbaren Text-Clips → SRT). App-Befehle `subtitles.add|import|export`, Tauri
    `read_subtitle_file`/`write_subtitle_file` (nur .srt/.vtt). Reiter „Untertitel“ (`SubtitleBrowser.tsx`);
    „Automatisch (KI)“ deaktiviert bis zur KI-Phase (Whisper).
    Text nach Vorlage `docs/ui-reference/text` (2026-10-22): TX1 Rasterer – `core.text` v2 mit Unterstrichen,
    Schreibweise (`TextCase`, beim Setzen angewandt), Leuchten, Kurve (Füllung gerade gerastert, dann auf einen Kreisbogen
    abgebildet – Rand/Schatten/Leuchten/Hintergrund folgen der Form) und Häkchen je Abschnitt (`strokeOn` …; aus = Werte
    bleiben). Golden „text-effects“ max. 0. TX2 Inspector (`TextInspector.tsx`): Reiter Text/Animation, Segmente
    Einfach (Blase/Effekte deaktiviert bis Quellen geklärt), Schriftart, Größe, Muster B/U/I, TT/tt/Tt, Farbe,
    Zeichen/Zeile, Ausrichten, „Voreingestellter Stil“ (`presets/text-looks.json`, Kacheln per WASM gerendert, setzt
    nur das Aussehen), Verwandeln + Mischung (`VideoBasic` ohne Zuschneiden), Rahmen/Hintergrund/Leuchten/Schatten/
    Kurve mit Häkchen; „Als Voreinstellung speichern“ = Befehl `text.savePreset` → `text-presets.json` in der
    App-Konfiguration (`editor/text-presets.ts`). Offen: Keyframe-Rauten für Text-Werte (KeyframeControl kennt nur
    Effekt-Parameter), Ausrichten oben/Mitte/unten bzw. senkrechter Text.
    TX3: Asset-Reiter Text (`TextBrowser.tsx`, Pillen-Navigation): Text hinzufügen (Standardtext + Stile), Deine →
    Voreinstellungen (eigene, Rechtsklick löscht; Klick = auf gewählten Text anwenden, sonst neuer Text), Texteffekte und
    Automatische Untertitel deaktiviert, Lokale Untertitel = Importfläche. Parser zusätzlich LRC (`parseLrc`) und ASS/SSA
    (`parseAss`), Auswahl nach Endung `parseSubtitleFile`. Reiter „Vorlagen“ entfernt (Nutzerwunsch: kein CapCut-Ding).
    TX4 (Text-Vorlagen, 2026-10-22): Nutzer-Material in `presets/text-vorlagen/` (.aep/.mogrt, nicht nutzbar, per
    `.gitignore` außerhalb von Git) diente nur als Vorbild. `core.text` v3: Schreibmaschine (`typewriter`, `typeSpeed`,
    `cursor`; `visible_chars` aus der Clip-Zeit, Layout bleibt das des ganzen Texts, Cursor blinkt danach 2×/s) und
    Hervorhebung (`highlightOn`: Text in `*Sternchen*` mit waagerechtem Verlauf Farbe 1 → 2). Zählung/Markierung EINMAL
    in `vx_core::text::shown_text`/`typed_len` (Schreibweise davor). Rasterer zeichnet Glyph für Glyph
    (`SwashCache::with_pixels`), hervorgehobene Zeichen in eigener Abdeckung. Vorlagen `presets/text-templates.json`
    (eigene Nachbauten, optional `core.animation`), Reiter Text → Vorlagen, `addTextTemplate`. `ParamRow` kann jetzt
    `bool` (Schalter). Golden „text-typewriter“ max. 0.
- **KI-Schnitt** (Plan `docs/PLAN-ki-schnitt.md`, freigegeben 2026-10-24: MCP in der laufenden App, Whisper lokal,
  Motion Graphics als eigene Vektor-Szene). K1 erledigt (2026-10-24): `src-tauri/src/ai_bridge.rs` = MCP „Streamable
  HTTP“ (nur JSON-Antworten, `tiny_http`, 127.0.0.1:47800, Token in `ai-bridge.json`, `Origin` → 403, Standard aus);
  Werkzeuge in `src/ai/` (`tools.ts` Definitionen, `describe.ts` Projektsicht für Claude, `run.ts` Ausführung +
  `vx_batch`, `useAiBridge.ts` Event `ai-call` ↔ `ai_reply`, Aufrufe nacheinander). Zeiten für Claude in Sekunden,
  aufs Bildraster gerastet; Keyframes an Mediaclips in Quellzeit umgerechnet. Undo: ein Aufruf = ein Schritt
  (`mergeKey ai:call:n`), gleiche `group` bzw. `vx_batch` = ein Schritt. `vx_new_project` verweigert bei
  ungespeicherten Änderungen. Import für Werkzeuge ohne nativen Dialog (`importPaths(…, {quiet})`), `insertMediaClip`
  kann Quellausschnitt/`newTrack`/feste IDs. Dialog „Claude verbinden“ (Befehl `app.connectClaude`, Menü) mit
  `claude mcp add`-Zeile. Live geprüft mit eigenem MCP-Client: Werkzeuge 5–160 ms. Achtung Dev: nach Änderungen
  an `src/ai/` die Seite neu laden (der Listener hält sonst das alte Modul).
  K2 erledigt (2026-10-24, Claude sieht das Material): `vx_media_frames` (Quellbilder über
  `vx_media::thumbnail::frame_jpeg`, gedreht + HDR-Tonemapping, Cache `%LOCALAPPDATA%/dev.vx.editor/ai/`),
  `vx_render_frames` (Sequenzbild = Export-Rechnung, `vx_export::cover::write_preview_jpeg`), `vx_analyze_media`
  (`vx_media::analysis`: ein ffmpeg-Lauf, `select=gt(scene,0.3)`+`showinfo` und `silencedetect −35 dB/0,35 s`,
  Job „analyze“, Cache `ai-analysis/<hash>.v1.json`); Tauri `src-tauri/src/ai_media.rs`. Bilder gehen nur als Pfad
  durchs IPC (`{type:"image", path}`), die Brücke bettet sie als Base64 ein (`inline_images`, nur aus `ai/`).
  Werkzeuge mit Bildern liefern `RichResult`. Gemessen: 4 Quellbilder 1,2 s (Cache 2 ms), Analyse 6-s-Datei 0,26 s,
  2 Sequenzbilder 1,5 s.
  K3 erledigt (2026-10-24, Spracherkennung): `vx_media::whisper` (16-kHz-WAV per ffmpeg, `whisper-cli -ojf -pp
-dtw large.v3.turbo -nfa`, Wörter aus Tokens: Leerzeichen am Anfang = neues Wort, `[_…]` fällt weg),
  `src-tauri/src/whisper.rs`: whisper.cpp b5454 (CPU, `whisper-bin-x64.zip`) und `ggml-large-v3-turbo-q5_0.bin`
  (HF-Commit fest) beim ersten Gebrauch geladen, SHA-256 geprüft, nach `%LOCALAPPDATA%/dev.vx.editor/whisper/`
  (Entwicklung: `VX_WHISPER_DIR`/`VX_WHISPER_MODEL`); Job „transcribe“, Cache `transcripts/<hash>-<modell>-<sprache>.v1.json`,
  gleiche Datei = ein Lauf (Warteliste). Threads = Kerne − 2. Gemessen (Core Ultra 9 185H): 60 s Sprache in 39 s.
  Untertitel `editor/auto-subtitles.ts` (Wörter über `clipLocalAt` auf die Timeline, Zeilen nach Satzende/Pause
  0,6 s/3,5 s, Zeichen je Zeile `fitChars` aus Bildbreite + Schriftgröße – Text bricht nicht um),
  `auto-subtitle-actions.ts`; Befehl `subtitles.auto` (Untertitel-Reiter + Text → Automatische Untertitel).
  Werkzeuge `vx_transcribe`, `vx_auto_subtitles` (antworten nach 9 min mit „läuft noch“, Job läuft weiter).
  Offen: GPU-Build (Vulkan/OpenVINO) für schnellere Erkennung.
  K4a–c erledigt (2026-10-24/25, Motion Graphics als Skript): Crate `vx-motion` – Szene (`scene.rs`: Gruppe/Form/
  Text, Matrix, Deckkraft, Mischmodi, Effekte Blur/Glow/Shadow, Masken), Pfade (`path.rs`, inkl. `trim`), CPU-Renderer
  (`render.rs`, tiny-skia + vx-text; Ebenen nur so groß wie Inhalt + Effekt-Rand, Schein/Schatten nur auf der Deckung
  und bei großen Radien in ½/¼ Auflösung, Ausgabe = bedeckter Ausschnitt; `render_scaled` für die Vorschau,
  Effektgrößen skalieren mit). Achtung tiny-skia: `fill_path` legt die Transform selbst auf den Shader – Verläufe
  ohne eigene Transform anlegen. Skripte `script.rs` (Rhai ~1.26.1, `no_time`, kein Modul-Import, 3 Mio.
  Operationen/Bild, 20 000 Elemente): `fn frame(c)` (c.t, duration, progress, width, height, p), `fn params()`
  (number/color/text/bool/vec2/choice; Startwert heißt `value` – `default` ist in Rhai reserviert), Baukasten mit
  Drehpunkt (Standard: Mitte der Form), Hilfen `ease.rs` (31 Kurven, spring, PCG-rand, noise), `fmt`/`thousands`.
  Doku für Claude `crates/vx-motion/API.md` (Beispiel läuft als Test). Generator `core.motion` (Parameter `script`,
  Skript-Einstellungen = normale Generator-Parameter, kein neues Schema), `MediaKind::Motion`, `vx_core::motion`
  (`MotionSpec`, `script_fonts`), `resolve()` → `VideoLayer.motion` (Fläche in Sequenzgröße, 1:1 wie Text).
  Export: `TextCache` rendert Motion als volle Fläche (`set_canvas`); Vorschau: WASM `motionRender` (Ausschnitt +
  `region`) → `layerQuadRegion` (Ausschnitt = Zuschnitt der vollen Fläche). Golden „motion“ max. 0. Gemessen
  (WASM, 1080×1920): Abspielen in ½ Auflösung 15 ms, Pausenbild 58 ms (nativ 23 ms). Inspector `MotionInspector`
  (Einstellungen als Regler über `ParamRow spec=…`, Text als Feld, Skript-Editor mit Fehlern + Strg+Enter),
  Befehl `timeline.addMotion` (Text → Motion Graphic), Werkzeuge `vx_motion_api`, `vx_add_motion`,
  `vx_update_motion` (Skript wird vorher übersetzt, Fehler mit Zeile); `vx_set_params`/`vx_set_keyframes` kennen
  Skript-Einstellungen. Schriften aus `font("…")` lädt Export (`fonts::project_variants`) und Vorschau vorab.
  WASM wächst durch Rhai auf ~6,2 MB.
  K4e erledigt (2026-10-25, Vorlagen): `presets/motion-templates.json` – 6 eigene Vorlagen (Bauchbinde, Zähler,
  Fortschrittsbalken, Abonnieren-Knopf, kinetischer Titel, Markierungskreis), Test `crates/vx-motion/tests/
templates.rs` rendert jede über ihre Dauer (Kontaktbogen `target/vx-motion-templates.png`). Achtung in Skripten:
  Linien der Länge 0 mit runden Enden zeichnen einen Punkt – erst zeigen, wenn sie wachsen. Eigene Vorlagen
  `editor/motion-templates.ts` (App-Konfiguration `motion-templates.json`, Tauri `read/write_motion_templates`),
  Befehl `motion.saveTemplate` (Inspector-Knopf, Namensdialog). Text → Motion Graphic = Kacheln mit Vorschau
  (`MotionTemplateGrid.tsx`, WASM bei 60 % der Dauer, 9:16), Rechtsklick löscht eigene. Werkzeuge
  `vx_motion_templates` (mit Einstellungen, optional Skript), `vx_add_motion {template}`, `vx_save_motion_template`.
  Offen: Keyframe-Rauten für Generator-Parameter, Rendern im Worker.
  K5 erledigt (2026-10-25, Schnitt-Anleitung): `src/ai/editing-guide.md` (Ablauf Brief → Sichten → Plan →
  Rohschnitt → Feinschnitt → Politur → Prüfen → Bericht, 9:16-Regeln, Motion-Design-Regeln) über das Werkzeug
  `vx_editing_guide` (plus Stilvorgaben des Nutzers aus der App-Konfiguration `editing-style.md`, gepflegt per
  `vx_save_editing_style`) – über die Brücke, damit sie in jeder Sitzung gilt; Server-Anleitung verweist darauf.
  Skill `.claude/skills/vx-edit/SKILL.md` (kurz, zeigt auf das Werkzeug). Nächster Schritt K6: Test mit
  echtem Material des Nutzers.
  Test-Hinweis: Läuft die installierte App, scheitert `tauri dev` an WebView2 (0x8007139F, gleicher Datenordner) –
  eigene Instanz mit `$env:WEBVIEW2_USER_DATA_FOLDER = "<scratchpad>\webview"` starten, Werkzeuge per CDP
  (`import('/src/ai/run.ts')` → `runTool`) aufrufen; Port 47800 gehört dann der installierten App.
- **Motion Graphics v2** (Plan `docs/PLAN-motion-v2.md`, aus der Film-Spezifikation des Nutzers 2026-10-25).
  MG1 erledigt (2026-10-25, Fehler aus dem Test): `vx_analyze_media` ohne Szenenwechsel (erstes Bild läuft immer
  durch `eq(n,0)`, wird beim Parsen verworfen – sonst ffmpeg −22); Rhai-Ausdruckstiefe 128/96;
  `vx_add_effect` mit `core.mask` (Form, Werte; Antwort `core.mask#<id>`); Glyphen: Inter-Symbolteil U+2000–2BFF
  (`fonts/inter-symbols-*.ttf`, aus Inter 4.1 per pyftsubset) + Rückfall auf Inter für Zeichen, die der gewählten
  Schrift fehlen (`TextRenderer::spans`). Hänger nach `vx_render_frames` (nicht reproduziert, Ursache vermutlich
  GPU): EIN wgpu-Gerät je Prozess (`renderer::shared_gpu`, neu bei Geräteverlust/Zeitüberschreitung),
  GPU-Warten max. 30 s; Vorschau startet bei WebGPU-Geräteverlust neu (`PreviewEngine.gpuLost`); Werkzeug-
  Warteschlange mit Frist 580 s je Aufruf (`useAiBridge`), `vx_render_frames` max. 120 s. Gemessen: 3 Bilder ~0,8 s,
  Wiedergabe läuft währenddessen weiter.
  MG2 erledigt (2026-10-25): `measure(text, size[, weight[, font]])` bzw. `measure(text(…)…)` → `#{w, h}` in
  Skripten = `TextRenderer::measure` (gleiches Layout wie `rasterize`, Zeilenkasten). `MotionScript::build_with`
  leiht dem Skriptlauf den Text-Renderer des zeichnenden `vx_motion::Renderer` (gleiche Schriften; ohne = nur Inter).
  GSAP-Kurven `ease::gsap` (`power3.inOut`, `back.out(1.7)`, `elastic.out(1, 0.3)`, `steps(5)` …), gegen GSAP 3.12.5
  auf 1e-6 geprüft; Keyframes nehmen GSAP-Namen als Bezier-Näherung (`gsapEasing` in `commands/params.ts`;
  elastic/bounce/steps → Fehler mit Hinweis auf Skript).
  MG3 erledigt (2026-10-25, Clip-Stil): Effekt `core.style` (Grund-Effekt, entsteht erst mit der ersten Änderung –
  `LAZY_BASE` in `commands/params.ts`): Eckenradius, Rand (innen) + Farbe, Schatten (Deckkraft, Farbe, Weichheit,
  Versatz), Größen in px einer 1080er-Fläche, keyframefähig. `resolve()` → `VideoLayer.style` (`LayerStyle` in
  Sequenz-Pixeln, nur Video/Bild, entfällt wenn wirkungslos). Geometrie EINMAL `geometry::compose_geometry`: Viereck
  um den Schatten erweitert (UV laufen linear weiter), Ecken jetzt `[x, y, u, v, lx, ly, 0, 0]` (32 Byte) + Uniform
  `Layer` 16 Werte; WASM `composeGeometry`/`composeGeometryRegion` (ersetzt `layerQuadRegion`). `compose.wgsl`:
  Abstandsfeld `round_box`, Kantenglättung über `fwidth`, Rand, Schatten darunter (smoothstep über ±Weichheit);
  ohne Stil unveränderter Weg. Inspector Video → Einfach Abschnitt „Stil“; KI über `vx_set_params`/`vx_set_keyframes`
  `core.style`. Golden „clip-style“ max. 1, alle anderen Szenen unverändert.
  MG4 erledigt (2026-10-25, Bildschirmaufnahmen): Video-Effekte `core.redact` (Reihenfolge 60: weichgezeichnete,
  getönte Fläche mit runden Ecken, Gauß-artig 12 × 12 Abtastpunkte, `defaultsActive`) und `core.zoom` (70: Zoom
  `scale` um `center`, Fenster an den Bildrand geklemmt = Formel 5.11 der Film-Spezifikation; Hervorhebungsrahmen
  `frameMin/Max`, zeichnet sich über `frameProgress` im Uhrzeigersinn ab oben Mitte, Strich in Anteilen der
  Bildhöhe). Beide auf dem Quellbild in Anzeigerichtung (Handyvideos), der Kasten des Clips bleibt; Unkenntlich
  zoomt mit. Werkzeuge `src/ai/tools-zoom.ts`: `vx_zoom_region` (Region in Quellpixeln, Standard-Zoom: Region mit
  10 % Luft, rein 0,65 s / raus 0,55 s `power3.inOut`, Rahmen 0,5 s nach Start, blendet 0,6 s vor Ende aus),
  `vx_redact` (eigene Instanz je Fläche über `addEffectInstance`, optional `from`/`to` per Größe mit „hold“).
  Golden „zoom-redact“ und „zoom-redact-rotated“ max. 0. Offen: Bedienung im Inspector (heute nur über Claude bzw.
  generische Parameter), Griffe im Player.
  MG5 erledigt (2026-10-25, Medien mit Transparenz): **Schema 10** `VideoInfo.alpha` (fehlt = deckend; Migration
  v9→v10 ohne Datenänderung – vorhandene Medien gelten bis zur Neuanalyse als deckend). Probe `has_alpha`:
  Pixelformat mit Alpha (`rgba`/`argb`/`yuva…`/`gbrap`/`ya…`/`pal8`) oder VP9 mit Tag `alpha_mode=1` (ProRes 4444
  meldet `yuva` auch ohne Transparenz). Decoder-Wahl EINMAL `vx_media::probe::alpha_decoder` (VP9 mit Alpha →
  `-c:v libvpx-vp9` vor `-i`, der eingebaute Decoder verwirft Alpha) – Export (`ClipFrames::open`) und Proxy.
  Vorschau: Bilder mit Alpha als Rasterbild (`decodeStill`: `createImageBitmap` ohne Vormultiplizieren →
  `VideoFrame.copyTo` RGBA → `textureLoad`; der Weg über `importExternalTexture` wich bis 41 Stufen ab), deckende
  Bilder bleiben VideoFrame. Videos mit Alpha immer über Proxy „Farbe oben, Alpha unten“ (doppelt hoch, Cache
  `<key>-alpha.mp4`), Eingangs-Vorspann `STACKED_PRELUDE` setzt beides zusammen (`LayerFrame.alphaStacked`, Ebene
  halb so hoch). Kachel-Hinweis „Alpha“. Tests: Probe, Proxy (WebM → 320×480), Export (VP9/ProRes 4444/PNG je 50 %
  über Blau), Golden „alpha-image“ (echte PNG, max. 1; Golden kann jetzt `image` aus `tests/golden/images/`).
  In der App geprüft: Vorschau = Export, Wiedergabe flüssig. Achtung Testdateien: `drawbox` auf transparenter
  Fläche setzt den Alphakanal nicht – `geq` mit `a=` nehmen.
  MG6 erledigt (2026-10-25, Kamera + Projekt-Werkzeuge): Wortbindung `src/ai/word-time.ts` – Zeit-Argumente, die ein
  Werkzeug in `AiTool.timeArgs` meldet („timeline“ bzw. „clip“ = ab Anfang von `clipId`), nehmen statt Sekunden
  `{word, mediaId?, occurrence?, after?, edge?, offset?}` (Schema `S.time`); aufgelöst zentral in `runChecked`
  (gilt auch in `vx_batch`) über das gecachte Transkript und `wordsOnTimeline` (herausgeschnittene Wörter zählen
  nicht; ohne `mediaId` das einzige Medium mit Ton). `src/ai/tools-camera.ts`: `vx_punch_in` (Muster 1,0/1,13/1,0/1,08/
  1,17/1,0/1,10 je Clip, Ursprung 50 %/38 % über `core.transform` scale + position, animierte Clips übersprungen),
  `vx_shake` (Positions-Keyframes ±16 px auf 1080, 0,215 s, linear, auf vorhandene Animation addiert). Datei
  `src/ai/tools-project.ts`: `vx_open_project`, `vx_save_project` (Pfad nötig bei neuem Projekt, Name folgt Datei),
  `vx_export` (wartet bis 9 min, sonst `vx_export_status`); `openProjectAt(…, {quiet})`/`saveProjectTo` werfen
  Fehler statt nativer Dialoge (die würden Claude blockieren). Schnitt-Anleitung kennt die neuen Werkzeuge.
  In der App geprüft: Speichern, Export (Punch-in + Wackler sichtbar), Öffnen.
  MG7 erledigt (2026-10-25, Soundeffekte): eigene Sounds EINMAL in `vx_core::sfx` (whoosh, whoosh_s, pop, click,
  ding, impact, riser nach Abschnitt 6 der Film-Spezifikation; 48 kHz, deterministischer Zufall je Sound,
  Spitze = Film-Pegel, `peak` = Sitzpunkt 0,55 bei Whoosh/Riser; `wav_bytes` 24 bit Dual-Mono). Gegen das
  Original `sfx.py` verglichen: Frequenzschwerpunkt und Lage der Spitze gleich. Tauri `sfx.rs`: Katalog = Kategorie
  „vx“ (immer, auch offline) + Kenney; `ensure_sfx("vx.<name>")` schreibt nach
  `%APPDATA%/dev.vx.editor/sfx/vx-v1/<Name>.wav` (neue Rezepte → neuer Ordner). Audio-Reiter:
  „VX“ zuerst, deutsche Namen, Vorhören über WASM `sfxSynth` (AudioBuffer, keine Datei). Werkzeuge `src/ai/tools-sfx.ts`: `vx_sfx_list`, `vx_add_sfx` (Sitzpunkt
  auf `at`, Wortbindung, vorne gekürzt am Timeline-Anfang, `gainDb`). In der App geprüft.
  MG8 erledigt (2026-10-25, Bausteine als Vorlagen): 16 Film-Bausteine (Abschnitt 5 der Spezifikation: Großtext mit
  Marker, Riesen-Zahl, Verbindung, Preis-Sticker, durchgestrichene Pillen, Checkliste, Vergleich, Zwei Optionen,
  Kapitel-Marker, Label-Tab, LIVE-Badge, getippter Prompt, Schritt-Liste, großer Titel, Info-Chips, Abspann).
  Quelle der Vorlagen jetzt `presets/motion-templates/` (`index.json` + je Vorlage `<id>.rhai`, gemeinsamer Vorspann
  `_prelude.rhai` = Design-Tokens + Bewegungs-Vokabular `vx_blur_in/slam/pop_in/whip_in/out/letters/words/
marker_word`, Größen in px einer 1080er-Fläche); `scripts/build-motion-templates.mjs` erzeugt
  `presets/motion-templates.json` (`--check` in `npm run check`). Rhai kann nichts importieren – der Vorspann steht
  in jedem Skript. Zeit-Einstellungen `*_at`/`times` = Sekunden ab Clipanfang (Wortbindung durch Claude). Skripte
  melden Töne in `fn sfx(c)` (`MotionScript::sounds` → `SoundCue{at, sound, gainDb}`, WASM `motionSounds`);
  Platzierung EINMAL `sfx-actions.ts::sfxClipCommands` (Spitze auf dem Ereignis) für `vx_add_sfx`,
  `vx_add_motion {sfx: true}` und Befehl `motion.addSounds` (Inspector, ein Undo-Schritt). Inter 900 (latin +
  latin-ext) mitgeliefert. Gestalten: `VX_TEMPLATE_FRAME=<id>:<s>[:<b>x<h>] cargo test -p vx-motion --test
templates single_frame` → `target/vx-motion-frame.png`. Achtung Rhai: `as` ist reserviert, keine Tupel.
  Renderer schneller (gleich in Vorschau und Export): Ebenen per eigener Ganzzahl-Schleife zusammensetzen (`over`,
  tiny-skias `draw_pixmap` kostete ~8 ns/Pixel), Schein/Schatten in ¼/½ Auflösung einfärben und separabel hochrechnen,
  Weichzeichnen ab σ 6 verkleinert, Entmultiplizieren per Kehrwert-Tabelle, Schatten bei Wort-/Buchstaben-Aufbau
  einmal je Gruppe. WASM ½ Auflösung: Film-Vorlagen max. ~26 ms/Bild (vorher 33), alte Vorlagen −30–40 %.
  Messen: `cargo test --release -p vx-motion --test templates timing -- --ignored --nocapture`.
  MG9 erledigt (2026-10-25, Stilregeln + Bildschirm-Karte): Werkzeug `vx_screen_card` (`src/ai/tools-screen.ts`):
  Clip auf einer Überlagerungsspur → Karte (Größe 1660/1920, `core.style` Radius 22/Rand/Schatten), Ein-/Ausflug
  über Keyframes (Position ±420/1920 der Breite, Deckkraft, `fx.blur`; 0,5 s expo.out / 0,3 s power3.in), Modus
  „full“ (wächst aus 70 %). Darunter Anpassungsclip mit `fx.blur` (Radius 1 ≈ σ 22 px bei 1080) + `core.adjust`
  (Leuchtkraft −0,09, Sättigung −0,22), Deckkraft 0,4 s ein / 0,35 s aus. Neuer Befehl `insertAdjustmentBelow`
  (Anpassungsclip UNTER einer Spur, freie Spur dazwischen oder neue direkt darunter). Zweiter Aufruf ersetzt den
  Hintergrund. Label-Tab-Vorlage sitzt mit `y = 0` auf der Kartenkante. Schnitt-Anleitung: Standard-Stil
  (Akzente, Richtung links, kein Bounce, Lesedauer, Sound auf jede Bewegung) und Ablauf für Bildschirmaufnahmen.
  MG10 erledigt (2026-10-25, Glas in Motion Graphics): Rhai `.backdrop(r)` (`Common.backdrop`, kein Effekt – sonst
  würde jedes Element isoliert). vx-motion zeichnet die Form (voll deckend, mit Deckkraft der umgebenden Gruppen)
  in eine Maske → `MotionImage.backdrop` + `backdrop_radius` (größter Radius je Ebene). Weichzeichnen macht die
  GPU unter der Ebene: EINE Kette `vx_core::resolve::backdrop_effects` (fx.blur, σ = 0,0184·Radius·Höhe, bis 4
  Durchgänge, WASM `backdropEffects`); beide Renderer setzen davor ab, zeichnen die Maske durch dieselbe
  Geometrie wie die Ebene und mischen über `fs_coverage_masked` (shaders/coverage.wgsl). Export:
  `Renderer::render_full(…, backdrops)`, `TextCache::backdrop`, `text::backdrops`; Vorschau: `RasterImage.backdrop`.
  Golden „motion-backdrop“ max. 1. Plan Motion Graphics v2 damit abgeschlossen.
- **Farb-Workspace** (Plan `docs/PLAN-farbe.md`, freigegeben 2026-10-25; nach JEDER Phase stoppen und Abnahme abwarten).
  Phase 1 erledigt (2026-10-25): **Schema 11** – `core.adjust` → Grade-Ebene `core.grade` (Migration: Verfahren
  `process: "v1"` rechnet exakt wie früher, Belichtung jetzt in EV = alter Wert × 2; alte Farb-Voreinstellungen werden
  beim Laden umgestellt). Grade = Effekt-Instanzen `core.grade` (Ebenen in Stapel-Reihenfolge, `mix`, `name`,
  Abschnitts-Schalter `basicOn/creativeOn/vignetteOn`), Befehle `editor/commands/grade.ts`. Verfahren v2: Schwarz-/
  Weißpunkt → Weißabgleich (Bradford, Planck-Kurve Kim et al., Matrix EINMAL in `vx_core::grade::pack` → Uniform
  ab Wert 28) → Belichtung → Weiß/Schwarz VOR Kontrast/Lichter/Schatten. CPU-Referenz `vx_core::grade` (Test GPU =
  CPU ≤ 1/255 in `renderer.rs`), WASM `gradeApply/gradeWhiteBalance/gradeAuto`. `effects::pack_uniforms` hängt die
  abgeleiteten Werte selbst an (`pack_params` = nur Parameter). `LayerEffect.instance` = Instanz-ID. Messung „Bild vor
  dieser Ebene“: `Compositor.probe` (Ausschnitt bzw. ≤ 256 px, Float32, Readback) über `engine/preview-probe.ts`;
  Pipetten Weißabgleich/Schwarz-/Weißpunkt (Strg = 5×5) und „Auto“ in `editor/grade-actions.ts` (nur Mediaclips).
  UI: Umschalter Schnitt | Farbe (Titelleiste, Alt+1/Alt+2, `useUi.workspace`), `app/ColorShell.tsx` (Referenzbilder- und
  Scopes-Platzhalter, Player, Grading-Panel `panels/color/GradingPanel.tsx`, Clip-Streifen + kompakte Timeline
  `ColorClipsPanel.tsx`), Tasten-Kontext/-Kategorie `color`. Bisherige Abschnitte (Eingangsfarbraum, Kurven, Räder,
  HSL, LUT) in `panels/color/color-sections.tsx` bis zu ihren Phasen. Inspector-Reiter Anpassen = nur noch Knopf
  „Im Farb-Workspace öffnen“. Slider: Umschalt fein, Alt schnell, Strg Raster, `edited` = Akzent; `Section` mit
  `edited`-Punkt und `persistKey`. KI: `src/ai/tools-color.ts` (`vx_color_get/set/layer/auto/pick`), Anleitung
  Abschnitt „Color“. In der App geprüft: Weißabgleich-Pipette macht den Punkt neutral (±0,001), Auto, Umstellen v1→v2.
  Offen: halbe Auflösung beim Ziehen, Panels je Fach tauschen, Pipetten an Anpassungsclips, Eingabe-LUT (→ Phase 3).
  Phase 2 erledigt (2026-10-26, Scopes): `src/engine/scopes.ts` – Compute-Pass auf dem fertigen (codierten)
  Bild im Compositor (`RenderOptions.scopes`), atomare Zähler: Waveform 6 Ebenen (R, G, B, Y, Cb, Cr) × Spalten
  (256/512/1024) × 512 Pegel, Vektorskop YUV/HLS, Messzähler (Histogramm 4 × 512, Bereiche, Tonzonen, Sättigung,
  Farbwinkel; Aufbau `scope-math.ts`) erst im Workgroup-Speicher, aus jedem 4. Bildpunkt. Anzeige zeichnet die GPU
  der Vorschau direkt in die Scope-Canvas (`registerScopeCanvas`, eigenes `configure` je Gerät), Raster/Zielfelder/
  Hautton-Linie 123°/Sampler-Marken als SVG (`panels/color/ScopesPanel.tsx`). Zählt nur, wenn ein Scope sichtbar
  ist oder eine Messung aussteht (`scopesDue`), beim Abspielen ≈ 12 fps bzw. „nur bei Pause“. „Vorher“ = zweites
  Render ohne `GRADING_EFFECTS` (`bypassColor`, `scopesOnly`). Einstellungen `engine/scope-settings.ts`
  (localStorage `vx.scopes.v1`, Befehle `scopes.*` in `app/commands/scope-commands.ts`). Pixel-Sampler: Befehl
  `scopes.sampler`, `SamplerOverlay` im Player, ein Texel per Kopie (`queueSample`). Claude: `vx_scopes`
  (Messanfrage an die Bildzeit gebunden, `requestScopeStats({time})`). Gemessen (GPU-Zeitstempel, Intel Arc,
  1080 × 1920): Zählen 0,85 ms, alle vier Scopes 1,5 ms. Achtung Messen: `onSubmittedWorkDone` hat in WebView2
  ~3 ms Latenz – GPU-Zeit nur mit `timestamp-query` messen.
- **Timeline-Überarbeitung** (2026-12-30). Vorschau = Ergebnis: Gesten rechnen den Befehl mit
  `editor/preview-command.ts` (gleicher Weg wie `history.execute`), die Timeline zeichnet `ClipPreview.result`; nichts
  liegt mehr übereinander, Nachbarn rücken live. `clip-drag.ts`: `runDrag` (Bildtakt, Auto-Scroll, Esc, Zeiger) mit
  `beginMove/Trim/Roll/Slip/Slide`; gezogene Clips schweben als Kopie (`FloatingClips`), der Landeplatz ist gestrichelt.
  Nur `TrackContent.tsx` hört auf die Vorschau, nicht das Panel (sonst rendern Werkzeugleiste und Spurköpfe pro Bild mit).
  Zielspur EINMAL `editor/track-hit.ts` (Mitte = Spur, Rand 7 px/darüber/darunter = neue Spur mit Einfügelinie), auch für
  den Medienpool. Greifzonen `edge-zones.ts` (reine Rechnung) + `EdgeHandles.tsx`: 10 px innen, 6 px außen, Rollen am
  Schnitt; Zonen müssen `e.stopPropagation()` am React-Ereignis rufen, sonst startet der Auswahlrahmen mit.
  Werkzeuge A/T/B/H/Z (`app/commands/timeline-commands.ts`), Zeiger als Tokens `--cursor-*`, während der Geste
  festgehalten (`ui/drag-cursor.ts`). Weitere Tasten: ↑/↓ Schnitt, `,`/`.` ein Bild, Strg+D, Strg+A, Strg+Komma.
  Spurhöhen folgen aus den Clip-Zonen (`--lane-*`, klein/mittel/groß per `data-track-size`); Spuren mit Ton im Clip haben
  `has-sound` – vorher ragten sie 17 px in die Nachbarspur. Befehle: `rollEdit`, `slipClip`, `slideClip`,
  `moveClips {newTrackAt, insertAt}`, `overlayTrack`; leere Spuren, die jemand angelegt hat, bleiben.
- **Projektstart/-einstellungen** (2026-12-30): keine Formatwahl mehr am Anfang. „Neues Projekt“ = 1080p30, das erste
  Video bestimmt Größe und Bildrate (`useUi.autoFormat`, `insertMediaClip {matchFormat}`, Hinweis mit Rückweg in
  `media-insert.ts`). `ProjectSettingsDialog.tsx`: Voreinstellungen bis DCI 4K, freie Größe, Bildrate, „Wie Clip“
  (`setSequenceSettings` = ein Undo-Schritt). `createNewProject(name, settings)`.
- **MCP** (2026-12-30): `src/ai/tools-edit.ts` – `vx_roll`, `vx_slip`, `vx_slide`, `vx_track`, `vx_enable_clips`,
  `vx_timeline_settings`; `vx_new_project`/`vx_set_format` mit freier Größe und fps, `vx_move_clip {newTrack}`.
  `scripts/build-wasm.mjs` beachtet `CARGO_TARGET_DIR` (Build-Ordner außerhalb von OneDrive möglich).
- Ergänzungen aus der UI-Referenz: Startseite mit „Neues Projekt“ + Projektliste (in Aufgabe 10), Inspector zeigt ohne Auswahl die Projekteinstellungen (in Aufgabe 27), Medienpool als Asset-Browser mit Kategorien.
