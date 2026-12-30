import type { MarkerColor } from "@vx/shared-types";
import type { MarkerRef } from "../editor/commands/markers";
import { create } from "zustand";
import type { ShortcutContext } from "./commands/types";

/** Zustand der Oberfläche, der NICHT ins Projekt gehört (kein Undo, nicht gespeichert). */
export type TimelineTool = "select" | "trim" | "blade" | "hand" | "zoom";

/** Spurhöhe der Timeline. */
export type TrackSize = "small" | "medium" | "large";

const TRACK_SIZE_KEY = "vx.timeline.trackSize";

function storedTrackSize(): TrackSize {
  try {
    const v = localStorage.getItem(TRACK_SIZE_KEY);
    return v === "small" || v === "large" ? v : "medium";
  } catch {
    return "medium";
  }
}

/**
 * Wofür die Pipette misst: HSL-Farbbereich, ein Punkt auf einer Tonkurve oder (Farb-Workspace,
 * Grade-Ebene) Weißabgleich, Schwarz- bzw. Weißpunkt.
 */
export type PipetteTarget =
  | "hsl"
  | "curve-luma"
  | "curve-red"
  | "curve-green"
  | "curve-blue"
  | "grade-wb"
  | "grade-black"
  | "grade-white";

/** Arbeitsbereich: Schnitt (Standard) oder Farbe (Farb-Workspace). */
export type Workspace = "edit" | "color";

const WORKSPACE_KEY = "vx.workspace";

function storedWorkspace(): Workspace {
  try {
    return localStorage.getItem(WORKSPACE_KEY) === "color" ? "color" : "edit";
  } catch {
    return "edit";
  }
}

interface UiState {
  /** „styleguide“ nur im Dev-Modus (src/app/StyleGuide.tsx). */
  view: "home" | "editor" | "styleguide";
  setView(view: UiState["view"]): void;
  /** Ausgewählte Medien im Medienpool. */
  selectedMedia: string[];
  setSelectedMedia(ids: string[]): void;
  /** Ausgewählte Clips in der Timeline (inkl. verknüpfter Partner). */
  selectedClips: string[];
  setSelectedClips(ids: string[]): void;
  /** Ausgewählter Übergang (schließt die Clip-Auswahl aus). */
  selectedTransition: string | null;
  setSelectedTransition(id: string | null): void;
  /** Magnetische Hauptspur (Einfügen schiebt, keine Lücken). Bearbeitungs-Einstellung. */
  magnetic: boolean;
  toggleMagnetic(): void;
  /** Einrasten an Kanten/Abspielkopf beim Ziehen und Trimmen (Alt gedrückt = vorübergehend aus). */
  /** „Verknüpfen“ (~): Partner (extrahierter Ton) werden mit ausgewählt, verschoben, getrimmt. */
  linked: boolean;
  toggleLinked(): void;
  snapping: boolean;
  toggleSnapping(): void;
  /** Skimming (Vorschauachse): der Player zeigt das Bild unter der Maus, der Kopf bleibt stehen. */
  skimming: boolean;
  toggleSkimming(): void;
  /** Waveform logarithmisch (dB) statt linear – leise Passagen (Dialog) besser sichtbar. */
  waveformLog: boolean;
  toggleWaveformLog(): void;
  /** Clip, dessen Zuschnitt gerade im Player bearbeitet wird (Zuschneiden-Modus). */
  cropClip: string | null;
  setCropClip(id: string | null): void;
  /** Maske, die gerade im Player bearbeitet wird (Inspector Video → Maske ist offen). */
  maskEdit: { clipId: string; maskId: string } | null;
  setMaskEdit(edit: { clipId: string; maskId: string } | null): void;
  /** Gewählter HSL-Farbbereich (Index in `HSL_RANGES`). */
  hslRange: number;
  setHslRange(index: number): void;
  /** Pipette aktiv (mit Ziel): der nächste Klick ins Player-Bild liest die Farbe dort. */
  pipette: PipetteTarget | null;
  setPipette(target: PipetteTarget | null): void;
  /** Ziel, das der Befehl `color.pipette` einschaltet (zuletzt benutzte Pipette). */
  pipetteTarget: PipetteTarget;
  setPipetteTarget(target: PipetteTarget): void;
  /** Strg-Klick mit der Pipette: Mittel über (2r + 1)² Quellpixel (Standard 5 × 5). */
  pipetteRadius: number;
  setPipetteRadius(radius: number): void;
  /** Arbeitsbereich (gemerkt pro Gerät, nicht im Projekt). */
  workspace: Workspace;
  setWorkspace(workspace: Workspace): void;
  /** Gewählte Grade-Ebene im Farb-Workspace (Instanz-ID; fehlt/ungültig = erste Ebene). */
  gradeLayer: string | null;
  setGradeLayer(id: string | null): void;
  /** Player-Zoom relativ zu „Einpassen“ (1 = ganzes Bild sichtbar). */
  playerZoom: number;
  setPlayerZoom(zoom: number): void;
  /** Player füllt das ganze Fenster (Vollbild). */
  playerFullscreen: boolean;
  setPlayerFullscreen(on: boolean): void;
  /** Keyframe-Rauten auf den Clips zeigen (Alt+K). */
  showKeyframes: boolean;
  setShowKeyframes(show: boolean): void;
  /** Farbe für neue Marker (Alt+M wechselt zur nächsten). */
  markerColor: MarkerColor;
  setMarkerColor(color: MarkerColor): void;
  /** Spurhöhe (gemerkt pro Gerät). */
  trackSize: TrackSize;
  setTrackSize(size: TrackSize): void;
  /**
   * Neue Sequenz ohne gewähltes Format: der erste Videoclip bestimmt Größe und Bildrate. Endet mit dem
   * ersten Videoclip oder sobald jemand das Format selbst einstellt.
   */
  autoFormat: boolean;
  setAutoFormat(on: boolean): void;
  /** Projekteinstellungen offen: für ein neues Projekt oder die offene Sequenz. */
  projectSettings: "new" | "edit" | null;
  setProjectSettings(mode: "new" | "edit" | null): void;
  /** Timeline-Werkzeug: Auswählen (A), Trimmen (T), Teilen (B), Hand (H), Zoom (Z). */
  tool: TimelineTool;
  setTool(tool: TimelineTool): void;
  /** Bereich mit dem Fokus (zuletzt angeklicktes Panel): bestimmt, welche Tasten gelten. */
  focusArea: ShortcutContext;
  setFocusArea(area: ShortcutContext): void;
  /** Export-Dialog offen (Befehl „file.export“ und Knopf in der Kopfzeile). */
  exportOpen: boolean;
  setExportOpen(open: boolean): void;
  /** Marker-Dialog offen (`focus` = Marker, dessen Name gleich bearbeitet wird). */
  markerDialog: { focus: MarkerRef | null } | null;
  setMarkerDialog(dialog: { focus: MarkerRef | null } | null): void;
  /** Spur, auf die sich der nächste Spurbefehl bezieht (Spurkopf-Knopf bzw. „…“-Menü). */
  targetTrack: string | null;
  setTargetTrack(id: string | null): void;
  /** Spur, deren Name gerade bearbeitet wird. */
  renamingTrack: string | null;
  setRenamingTrack(id: string | null): void;
  /** Kurzbefehle-Dialog offen (Befehl „app.shortcuts“). */
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  /** Dialog „Claude verbinden“ offen (Befehl „app.connectClaude“). */
  aiBridgeOpen: boolean;
  setAiBridgeOpen(open: boolean): void;
  /** Dateien werden gerade über das Fenster gezogen. */
  fileDragActive: boolean;
  setFileDragActive(active: boolean): void;
}

export const useUi = create<UiState>()((set) => ({
  view: "home",
  setView: (view) => set({ view }),
  selectedMedia: [],
  setSelectedMedia: (selectedMedia) => set({ selectedMedia }),
  selectedClips: [],
  // Clip-Auswahl (auch „nichts“ per Klick ins Leere) hebt die Auswahl eines Übergangs auf.
  setSelectedClips: (selectedClips) => set({ selectedClips, selectedTransition: null }),
  selectedTransition: null,
  setSelectedTransition: (selectedTransition) =>
    set((s) => ({
      selectedTransition,
      selectedClips: selectedTransition ? [] : s.selectedClips,
    })),
  magnetic: true,
  toggleMagnetic: () => set((s) => ({ magnetic: !s.magnetic })),
  linked: true,
  toggleLinked: () => set((s) => ({ linked: !s.linked })),
  snapping: true,
  toggleSnapping: () => set((s) => ({ snapping: !s.snapping })),
  skimming: false,
  toggleSkimming: () => set((s) => ({ skimming: !s.skimming })),
  waveformLog: false,
  toggleWaveformLog: () => set((s) => ({ waveformLog: !s.waveformLog })),
  cropClip: null,
  setCropClip: (cropClip) => set({ cropClip }),
  maskEdit: null,
  setMaskEdit: (maskEdit) =>
    set((s) =>
      s.maskEdit?.clipId === maskEdit?.clipId && s.maskEdit?.maskId === maskEdit?.maskId
        ? s
        : { maskEdit },
    ),
  hslRange: 0,
  setHslRange: (hslRange) => set({ hslRange }),
  pipette: null,
  setPipette: (pipette) => set({ pipette }),
  pipetteTarget: "hsl",
  setPipetteTarget: (pipetteTarget) => set({ pipetteTarget }),
  pipetteRadius: 2,
  setPipetteRadius: (pipetteRadius) =>
    set({ pipetteRadius: Math.max(0, Math.min(10, pipetteRadius)) }),
  workspace: storedWorkspace(),
  setWorkspace: (workspace) => {
    try {
      localStorage.setItem(WORKSPACE_KEY, workspace);
    } catch {
      // nicht speicherbar – kein Problem
    }
    set({ workspace });
  },
  gradeLayer: null,
  setGradeLayer: (gradeLayer) => set({ gradeLayer }),
  playerZoom: 1,
  setPlayerZoom: (playerZoom) => set({ playerZoom }),
  playerFullscreen: false,
  setPlayerFullscreen: (playerFullscreen) => set({ playerFullscreen }),
  showKeyframes: true,
  setShowKeyframes: (showKeyframes) => set({ showKeyframes }),
  markerColor: "orange",
  setMarkerColor: (markerColor) => set({ markerColor }),
  trackSize: storedTrackSize(),
  setTrackSize: (trackSize) => {
    try {
      localStorage.setItem(TRACK_SIZE_KEY, trackSize);
    } catch {
      // nicht speicherbar – gilt dann nur für diese Sitzung
    }
    set({ trackSize });
  },
  autoFormat: false,
  setAutoFormat: (autoFormat) => set({ autoFormat }),
  projectSettings: null,
  setProjectSettings: (projectSettings) => set({ projectSettings }),
  tool: "select",
  setTool: (tool) => set({ tool }),
  focusArea: "timeline",
  setFocusArea: (focusArea) => set((s) => (s.focusArea === focusArea ? s : { focusArea })),
  exportOpen: false,
  setExportOpen: (exportOpen) => set({ exportOpen }),
  markerDialog: null,
  setMarkerDialog: (markerDialog) => set({ markerDialog }),
  targetTrack: null,
  setTargetTrack: (targetTrack) => set({ targetTrack }),
  renamingTrack: null,
  setRenamingTrack: (renamingTrack) => set({ renamingTrack }),
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  aiBridgeOpen: false,
  setAiBridgeOpen: (aiBridgeOpen) => set({ aiBridgeOpen }),
  fileDragActive: false,
  setFileDragActive: (fileDragActive) => set({ fileDragActive }),
}));
