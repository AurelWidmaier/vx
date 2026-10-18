import {
  AudioLines,
  AudioWaveform,
  Download,
  Expand,
  FolderOpen,
  House,
  Keyboard,
  Magnet,
  Plus,
  Redo2,
  ScanEye,
  ScanLine,
  Save,
  SeparatorVertical,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  deleteSelectedClips,
  liveSelection,
  splitAtPlayhead,
  toggleAudioExtraction,
} from "../../editor/clip-actions";
import { sequenceDuration } from "../../editor/commands/timeline";
import { deleteSelectedMedia, selectAllMedia } from "../../editor/media-actions";
import { importDialog } from "../../editor/media-import";
import {
  goHome,
  openProjectDialog,
  saveProject,
  saveProjectAs,
} from "../../editor/project-actions";
import { selectRootSequence, useEditor } from "../../editor/store";
import { goToEnd, goToStart, stepFrames, stepSeconds } from "../../editor/transport-actions";
import { useTransport } from "../../editor/transport";
import { pause, play, togglePlayback } from "../../engine/playback";
import { useTimelineView } from "../../panels/timeline/view-store";
import { isPanelCollapsed, resetLayout, togglePanel } from "../layout";
import { useUi } from "../ui-store";
import type { AppCommand, Binding } from "./types";

const key = (...chords: string[]): Binding[] => chords.map((chord) => ({ kind: "key", chord }));
const inEditor = () => useUi.getState().view === "editor";
const hasClipSelection = () => inEditor() && liveSelection().length > 0;
const hasContent = () =>
  inEditor() && sequenceDuration(selectRootSequence(useEditor.getState())) > 0;

/** Liegt ein Clip unter dem Abspielkopf (bzw. ist etwas ausgewählt)? Dann ist Teilen möglich. */
function canSplit(): boolean {
  if (!inEditor()) return false;
  const playhead = useTransport.getState().playhead;
  return selectRootSequence(useEditor.getState()).tracks.some((t) =>
    t.clips.some((c) => c.start < playhead && c.start + c.duration > playhead),
  );
}

/**
 * Eingebaute Befehle mit Standardbelegung (docs/PLAN-phase2.md, Abschnitt 6.5). IDs sind stabil –
 * Tastenprofile speichern sie. Titel unter `cmd.<id>` in den Sprachdateien.
 */
export const BUILTIN_COMMANDS: AppCommand[] = [
  // ---- Datei / Grundlegendes ----
  {
    id: "file.home",
    titleKey: "cmd.file.home",
    category: "basic",
    context: "global",
    icon: House,
    defaultBindings: key("Mod+N"),
    allowInTextInput: true,
    enabled: inEditor,
    run: () => goHome(),
  },
  {
    id: "file.open",
    titleKey: "cmd.file.open",
    category: "basic",
    context: "global",
    icon: FolderOpen,
    defaultBindings: key("Mod+O"),
    allowInTextInput: true,
    run: () => openProjectDialog(),
  },
  {
    id: "file.save",
    titleKey: "cmd.file.save",
    category: "basic",
    context: "global",
    icon: Save,
    defaultBindings: key("Mod+S"),
    allowInTextInput: true,
    enabled: inEditor,
    run: async () => void (await saveProject()),
  },
  {
    // Strg+Umschalt+S gehört „Audio extrahieren“ (Plan 6.5, bestätigt).
    id: "file.saveAs",
    titleKey: "cmd.file.saveAs",
    category: "basic",
    context: "global",
    defaultBindings: key("Mod+Alt+S"),
    allowInTextInput: true,
    enabled: inEditor,
    run: async () => void (await saveProjectAs()),
  },
  {
    id: "file.export",
    titleKey: "cmd.file.export",
    category: "basic",
    context: "global",
    icon: Download,
    defaultBindings: key("Mod+E"),
    enabled: hasContent,
    run: () => useUi.getState().setExportOpen(true),
  },
  {
    id: "app.shortcuts",
    titleKey: "cmd.app.shortcuts",
    category: "other",
    context: "global",
    icon: Keyboard,
    defaultBindings: key("Mod+Alt+K"),
    run: () => useUi.getState().setShortcutsOpen(true),
  },
  {
    id: "media.import",
    titleKey: "cmd.media.import",
    category: "basic",
    context: "global",
    icon: Plus,
    defaultBindings: key("Mod+I"),
    enabled: inEditor,
    run: () => importDialog(),
  },
  {
    id: "edit.undo",
    titleKey: "cmd.edit.undo",
    category: "basic",
    context: "global",
    icon: Undo2,
    defaultBindings: key("Mod+Z"),
    repeat: true,
    enabled: (ctx) => inEditor() && ctx.editor.history.past.length > 0,
    run: (ctx) => ctx.editor.undo(),
  },
  {
    id: "edit.redo",
    titleKey: "cmd.edit.redo",
    category: "basic",
    context: "global",
    icon: Redo2,
    defaultBindings: key("Mod+Y", "Mod+Shift+Z"),
    repeat: true,
    enabled: (ctx) => inEditor() && ctx.editor.history.future.length > 0,
    run: (ctx) => ctx.editor.redo(),
  },

  // ---- Player ----
  {
    id: "playback.toggle",
    titleKey: "cmd.playback.toggle",
    category: "player",
    context: "global",
    defaultBindings: key("Space"),
    enabled: hasContent,
    run: togglePlayback,
  },
  {
    id: "playback.pause",
    titleKey: "cmd.playback.pause",
    category: "player",
    context: "global",
    defaultBindings: key("K"),
    enabled: inEditor,
    run: pause,
  },
  {
    id: "playback.play",
    titleKey: "cmd.playback.play",
    category: "player",
    context: "global",
    defaultBindings: key("L"),
    enabled: hasContent,
    run: () => play(),
  },
  {
    id: "playhead.prevFrame",
    titleKey: "cmd.playhead.prevFrame",
    category: "player",
    context: "global",
    defaultBindings: key("ArrowLeft"),
    repeat: true,
    enabled: inEditor,
    run: () => stepFrames(-1),
  },
  {
    id: "playhead.nextFrame",
    titleKey: "cmd.playhead.nextFrame",
    category: "player",
    context: "global",
    defaultBindings: key("ArrowRight"),
    repeat: true,
    enabled: inEditor,
    run: () => stepFrames(1),
  },
  {
    id: "playhead.back1s",
    titleKey: "cmd.playhead.back1s",
    category: "player",
    context: "global",
    defaultBindings: key("Shift+ArrowLeft"),
    repeat: true,
    enabled: inEditor,
    run: () => stepSeconds(-1),
  },
  {
    id: "playhead.forward1s",
    titleKey: "cmd.playhead.forward1s",
    category: "player",
    context: "global",
    defaultBindings: key("Shift+ArrowRight"),
    repeat: true,
    enabled: inEditor,
    run: () => stepSeconds(1),
  },
  {
    id: "playhead.start",
    titleKey: "cmd.playhead.start",
    category: "player",
    context: "global",
    defaultBindings: key("Home"),
    enabled: inEditor,
    run: goToStart,
  },
  {
    id: "playhead.end",
    titleKey: "cmd.playhead.end",
    category: "player",
    context: "global",
    defaultBindings: key("End"),
    enabled: inEditor,
    run: goToEnd,
  },

  // ---- Timeline ----
  {
    id: "timeline.split",
    titleKey: "cmd.timeline.split",
    category: "timeline",
    context: "global",
    icon: SeparatorVertical,
    defaultBindings: key("Mod+B"),
    enabled: canSplit,
    run: splitAtPlayhead,
  },
  {
    id: "timeline.delete",
    titleKey: "cmd.timeline.delete",
    category: "timeline",
    context: "timeline",
    icon: Trash2,
    defaultBindings: key("Delete", "Backspace"),
    enabled: hasClipSelection,
    run: () => void deleteSelectedClips(false),
  },
  {
    id: "timeline.rippleDelete",
    titleKey: "cmd.timeline.rippleDelete",
    category: "timeline",
    context: "timeline",
    defaultBindings: key("Shift+Delete", "Shift+Backspace"),
    enabled: hasClipSelection,
    run: () => void deleteSelectedClips(true),
  },
  {
    id: "timeline.extractAudio",
    titleKey: "cmd.timeline.extractAudio",
    category: "timeline",
    context: "global",
    icon: AudioLines,
    defaultBindings: key("Mod+Shift+S"),
    enabled: hasClipSelection,
    run: () => void toggleAudioExtraction(),
  },
  {
    id: "timeline.toggleMagnet",
    titleKey: "cmd.timeline.toggleMagnet",
    category: "timeline",
    context: "global",
    icon: Magnet,
    defaultBindings: key("P"),
    enabled: inEditor,
    checked: () => useUi.getState().magnetic,
    run: () => useUi.getState().toggleMagnetic(),
  },
  {
    id: "timeline.toggleSnapping",
    titleKey: "cmd.timeline.toggleSnapping",
    category: "timeline",
    context: "global",
    icon: ScanLine,
    defaultBindings: key("N"),
    enabled: inEditor,
    checked: () => useUi.getState().snapping,
    run: () => useUi.getState().toggleSnapping(),
  },
  {
    id: "timeline.toggleSkimming",
    titleKey: "cmd.timeline.toggleSkimming",
    category: "timeline",
    context: "global",
    icon: ScanEye,
    defaultBindings: key("S"),
    enabled: inEditor,
    checked: () => useUi.getState().skimming,
    run: () => useUi.getState().toggleSkimming(),
  },
  {
    id: "timeline.toggleWaveformScale",
    titleKey: "cmd.timeline.toggleWaveformScale",
    category: "timeline",
    context: "global",
    icon: AudioWaveform,
    enabled: inEditor,
    checked: () => useUi.getState().waveformLog,
    run: () => useUi.getState().toggleWaveformLog(),
  },
  {
    id: "timeline.zoomIn",
    titleKey: "cmd.timeline.zoomIn",
    category: "timeline",
    context: "global",
    icon: ZoomIn,
    // QWERTZ liefert „+“, QWERTY „=“ (auf derselben Taste).
    defaultBindings: key("Mod++", "Mod+="),
    repeat: true,
    enabled: () => inEditor() && useTimelineView.getState().controls !== null,
    run: () => useTimelineView.getState().controls?.zoomBy(1.5),
  },
  {
    id: "timeline.zoomOut",
    titleKey: "cmd.timeline.zoomOut",
    category: "timeline",
    context: "global",
    icon: ZoomOut,
    defaultBindings: key("Mod+-"),
    repeat: true,
    enabled: () => inEditor() && useTimelineView.getState().controls !== null,
    run: () => useTimelineView.getState().controls?.zoomBy(1 / 1.5),
  },
  {
    id: "timeline.fit",
    titleKey: "cmd.timeline.fit",
    category: "timeline",
    context: "global",
    icon: Expand,
    defaultBindings: key("Shift+Z"),
    enabled: () => inEditor() && useTimelineView.getState().controls !== null,
    run: () => useTimelineView.getState().controls?.fit(),
  },

  // ---- Medien ----
  {
    id: "media.delete",
    titleKey: "cmd.media.delete",
    category: "other",
    context: "mediaPool",
    icon: Trash2,
    defaultBindings: key("Delete", "Backspace"),
    enabled: () => inEditor() && useUi.getState().selectedMedia.length > 0,
    run: () => void deleteSelectedMedia(),
  },
  {
    id: "media.selectAll",
    titleKey: "cmd.media.selectAll",
    category: "other",
    context: "mediaPool",
    defaultBindings: key("Mod+A"),
    enabled: inEditor,
    run: selectAllMedia,
  },

  // ---- Ansicht ----
  {
    id: "view.toggleMediaPool",
    titleKey: "cmd.view.toggleMediaPool",
    category: "other",
    context: "global",
    enabled: inEditor,
    checked: () => !isPanelCollapsed("media-pool"),
    run: () => togglePanel("media-pool"),
  },
  {
    id: "view.toggleInspector",
    titleKey: "cmd.view.toggleInspector",
    category: "other",
    context: "global",
    enabled: inEditor,
    checked: () => !isPanelCollapsed("inspector"),
    run: () => togglePanel("inspector"),
  },
  {
    id: "view.toggleTimeline",
    titleKey: "cmd.view.toggleTimeline",
    category: "other",
    context: "global",
    enabled: inEditor,
    checked: () => !isPanelCollapsed("timeline"),
    run: () => togglePanel("timeline"),
  },
  {
    id: "view.resetLayout",
    titleKey: "cmd.view.resetLayout",
    category: "other",
    context: "global",
    enabled: inEditor,
    run: resetLayout,
  },
];

/** Nur im Dev-Modus: Style-Guide ein/aus. */
export const DEV_COMMANDS: AppCommand[] = [
  {
    id: "dev.styleGuide",
    titleKey: "cmd.dev.styleGuide",
    category: "other",
    context: "global",
    defaultBindings: key("Mod+Alt+Shift+G"),
    allowInTextInput: true,
    run: () => {
      const ui = useUi.getState();
      ui.setView(ui.view === "styleguide" ? "home" : "styleguide");
    },
  },
];
