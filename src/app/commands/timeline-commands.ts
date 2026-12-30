import {
  CopyPlus,
  FilePlus2,
  Hand,
  MoveHorizontal,
  Rows2,
  Rows3,
  Rows4,
  Search,
  Settings2,
} from "lucide-react";
import {
  duplicateSelection,
  jumpToCut,
  liveSelection,
  nudgeSelection,
  selectAllClips,
} from "../../editor/clip-actions";
import { sequenceDuration } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useUi, type TimelineTool, type TrackSize } from "../ui-store";
import type { AppCommand, Binding } from "./types";

const key = (...chords: string[]): Binding[] => chords.map((chord) => ({ kind: "key", chord }));
const inEditor = () => useUi.getState().view === "editor";
const hasSelection = () => inEditor() && liveSelection().length > 0;
const hasContent = () =>
  inEditor() && sequenceDuration(selectRootSequence(useEditor.getState())) > 0;

const tool = (
  id: string,
  value: TimelineTool,
  chord: string,
  icon: AppCommand["icon"],
): AppCommand => ({
  id,
  titleKey: `cmd.${id}`,
  category: "timeline",
  context: "timeline",
  icon,
  defaultBindings: key(chord),
  enabled: inEditor,
  checked: () => useUi.getState().tool === value,
  // Umschalter wie die Klinge: dieselbe Taste führt zurück zum Auswählen.
  run: () => useUi.getState().setTool(useUi.getState().tool === value ? "select" : value),
});

const trackSize = (id: string, value: TrackSize, icon: AppCommand["icon"]): AppCommand => ({
  id,
  titleKey: `cmd.${id}`,
  category: "timeline",
  context: "timeline",
  icon,
  enabled: inEditor,
  checked: () => useUi.getState().trackSize === value,
  run: () => useUi.getState().setTrackSize(value),
});

/** Werkzeuge, Navigation und Auswahl der Timeline sowie Projekt anlegen/einstellen. */
export const TIMELINE_COMMANDS: AppCommand[] = [
  {
    id: "file.new",
    titleKey: "cmd.file.new",
    category: "basic",
    context: "global",
    icon: FilePlus2,
    defaultBindings: key("Mod+Shift+N"),
    allowInTextInput: true,
    run: () => useUi.getState().setProjectSettings("new"),
  },
  {
    id: "project.settings",
    titleKey: "cmd.project.settings",
    category: "basic",
    context: "global",
    icon: Settings2,
    defaultBindings: key("Mod+,"),
    enabled: inEditor,
    run: () => useUi.getState().setProjectSettings("edit"),
  },
  tool("timeline.toolTrim", "trim", "T", MoveHorizontal),
  tool("timeline.toolHand", "hand", "H", Hand),
  tool("timeline.toolZoom", "zoom", "Z", Search),
  {
    id: "playhead.prevCut",
    titleKey: "cmd.playhead.prevCut",
    category: "timeline",
    context: "timeline",
    defaultBindings: key("ArrowUp"),
    repeat: true,
    enabled: hasContent,
    run: () => jumpToCut(-1),
  },
  {
    id: "playhead.nextCut",
    titleKey: "cmd.playhead.nextCut",
    category: "timeline",
    context: "timeline",
    defaultBindings: key("ArrowDown"),
    repeat: true,
    enabled: hasContent,
    run: () => jumpToCut(1),
  },
  {
    id: "clip.nudgeLeft",
    titleKey: "cmd.clip.nudgeLeft",
    category: "timeline",
    context: "timeline",
    defaultBindings: key(","),
    repeat: true,
    enabled: hasSelection,
    run: () => nudgeSelection(-1),
  },
  {
    id: "clip.nudgeRight",
    titleKey: "cmd.clip.nudgeRight",
    category: "timeline",
    context: "timeline",
    defaultBindings: key("."),
    repeat: true,
    enabled: hasSelection,
    run: () => nudgeSelection(1),
  },
  {
    id: "clip.duplicate",
    titleKey: "cmd.clip.duplicate",
    category: "timeline",
    context: "timeline",
    icon: CopyPlus,
    defaultBindings: key("Mod+D"),
    enabled: hasSelection,
    run: () => duplicateSelection(),
  },
  {
    id: "timeline.selectAll",
    titleKey: "cmd.timeline.selectAll",
    category: "timeline",
    context: "timeline",
    defaultBindings: key("Mod+A"),
    enabled: hasContent,
    run: () => selectAllClips(),
  },
  trackSize("timeline.trackSmall", "small", Rows4),
  trackSize("timeline.trackMedium", "medium", Rows3),
  trackSize("timeline.trackLarge", "large", Rows2),
];
