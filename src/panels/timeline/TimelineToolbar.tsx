import {
  ArrowLeftToLine,
  ArrowRightToLine,
  AudioWaveform,
  ChevronDown,
  Crop,
  Diamond,
  Expand,
  FlipHorizontal,
  Flag,
  Link2,
  Magnet,
  Mic,
  MousePointer2,
  Plus,
  Redo2,
  Rewind,
  RotateCw,
  ScanLine,
  Scissors,
  ScanEye,
  SeparatorVertical,
  Shield,
  Snowflake,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { deleteSelectedClips, splitAtPlayhead } from "../../editor/clip-actions";
import { importDialog } from "../../editor/media-import";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useTransport } from "../../editor/transport";
import { IconButton } from "../../ui/IconButton";
import { openMenuAt } from "../../ui/menu-store";
import { Slider } from "../../ui/Slider";
import { MAX_ZOOM, MIN_ZOOM, useTimelineView } from "./view-store";

const ZOOM_SPEC = { min: MIN_ZOOM, max: MAX_ZOOM, step: 0.01, scale: "log" } as const;

/**
 * Werkzeugleiste der Timeline (32 px, nackte Strich-Icons). Alle Werkzeuge der Vorlage sind sichtbar;
 * was noch nicht gebaut ist, ist deaktiviert und sagt im Tooltip, dass es später kommt.
 * Ab M2 rufen die Knöpfe Befehle aus der Command-Registry auf; die Tasten im Tooltip stammen dann
 * aus dem aktiven Tastenprofil (hier: Standardbelegung).
 */
export function TimelineToolbar({
  onZoom,
  zoomTarget,
  onFit,
}: {
  /** Zoom um den Abspielkopf auf einen neuen Wert (Pixel pro Sekunde). */
  /** `smooth` = geglättet (Knöpfe); der Schieber folgt der Maus direkt. */
  onZoom(pxPerSecond: number, smooth: boolean): void;
  /** Laufendes Zoom-Ziel: mehrere Klicks hintereinander addieren sich. */
  zoomTarget(): number;
  onFit(): void;
}) {
  const { t } = useTranslation();
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const lastStep = useEditor((s) => s.history.past.at(-1)?.labelKey);
  const nextStep = useEditor((s) => s.history.future[0]?.labelKey);
  const hasSelection = useUi((s) => s.selectedClips.length > 0);
  const magnetic = useUi((s) => s.magnetic);
  const toggleMagnetic = useUi((s) => s.toggleMagnetic);
  const snapping = useUi((s) => s.snapping);
  const toggleSnapping = useUi((s) => s.toggleSnapping);
  const skimming = useUi((s) => s.skimming);
  const toggleSkimming = useUi((s) => s.toggleSkimming);
  const waveformLog = useUi((s) => s.waveformLog);
  const toggleWaveformLog = useUi((s) => s.toggleWaveformLog);
  const pxPerSecond = useTimelineView((s) => s.pxPerSecond);
  const canSplit = useCanSplit();
  const later = t("app.comingSoon");

  /** Platzhalter: sichtbar, aber ohne Funktion (Tooltip erklärt es). */
  const soon = (icon: LucideIcon, key: string, shortcut?: string) => (
    <IconButton icon={icon} label={`${t(key)} – ${later}`} shortcut={shortcut} disabled />
  );

  return (
    <div className="timeline__toolbar" role="toolbar" aria-label={t("panels.timeline")}>
      <IconButton
        icon={Plus}
        label={t("timeline.add")}
        shortcut="Mod+I"
        onClick={() => void importDialog()}
      />
      <span className="toolbar-tool">
        <IconButton icon={MousePointer2} label={t("timeline.select")} shortcut="A" active />
        <button
          type="button"
          className="toolbar-tool__more"
          aria-label={t("timeline.tools")}
          aria-haspopup="menu"
          onClick={(e) =>
            openMenuAt(e.currentTarget, [
              {
                label: t("timeline.select"),
                icon: MousePointer2,
                shortcut: "A",
                checked: true,
                onSelect: () => {},
              },
              {
                label: t("timeline.bladeTool"),
                icon: Scissors,
                shortcut: "B",
                disabled: true,
                onSelect: () => {},
              },
              { kind: "separator" },
              {
                label: t("timeline.selectLeft"),
                shortcut: "[",
                disabled: true,
                onSelect: () => {},
              },
              {
                label: t("timeline.selectRight"),
                shortcut: "]",
                disabled: true,
                onSelect: () => {},
              },
            ])
          }
        >
          <ChevronDown size={12} strokeWidth={2} />
        </button>
      </span>
      <span className="toolbar-divider" />
      <IconButton
        icon={Undo2}
        label={lastStep ? t("timeline.undoWith", { action: t(lastStep) }) : t("timeline.undo")}
        shortcut="Mod+Z"
        disabled={!lastStep}
        onClick={undo}
      />
      <IconButton
        icon={Redo2}
        label={nextStep ? t("timeline.redoWith", { action: t(nextStep) }) : t("timeline.redo")}
        shortcut="Mod+Shift+Z"
        disabled={!nextStep}
        onClick={redo}
      />
      <span className="toolbar-divider" />
      <IconButton
        icon={SeparatorVertical}
        label={t("timeline.split")}
        shortcut="Mod+B"
        disabled={!canSplit}
        onClick={splitAtPlayhead}
      />
      {soon(ArrowLeftToLine, "timeline.deleteLeft", "Q")}
      {soon(ArrowRightToLine, "timeline.deleteRight", "W")}
      <IconButton
        icon={Trash2}
        label={t("timeline.delete")}
        shortcut="Backspace"
        disabled={!hasSelection}
        onClick={() => deleteSelectedClips(false)}
      />
      {soon(Shield, "timeline.toggleClip", "V")}
      {soon(Crop, "timeline.crop")}
      <span className="toolbar-divider" />
      {soon(Snowflake, "timeline.freeze")}
      {soon(Rewind, "timeline.reverse")}
      {soon(FlipHorizontal, "timeline.mirror")}
      {soon(RotateCw, "timeline.rotate")}
      {soon(Flag, "timeline.marker", "M")}
      {soon(Diamond, "timeline.keyframe", "Shift+Alt+K")}

      <span className="toolbar-spacer" />

      {soon(Mic, "timeline.record")}
      <IconButton
        icon={Magnet}
        label={t("timeline.magnet")}
        shortcut="P"
        active={magnetic}
        onClick={toggleMagnetic}
      />
      <IconButton
        icon={ScanLine}
        label={t("timeline.snapping")}
        shortcut="N"
        active={snapping}
        onClick={toggleSnapping}
      />
      {soon(Link2, "timeline.linking", "~")}
      <IconButton
        icon={ScanEye}
        label={t("timeline.skimming")}
        shortcut="S"
        active={skimming}
        onClick={toggleSkimming}
      />
      <IconButton
        icon={AudioWaveform}
        label={t(waveformLog ? "timeline.waveformLog" : "timeline.waveformLinear")}
        active={waveformLog}
        onClick={toggleWaveformLog}
      />
      <span className="toolbar-divider" />
      <IconButton icon={Expand} label={t("timeline.fit")} shortcut="Shift+Z" onClick={onFit} />
      <IconButton
        icon={ZoomOut}
        label={t("timeline.zoomOut")}
        shortcut="Mod+-"
        onClick={() => onZoom(zoomTarget() / 1.5, true)}
      />
      <span className="toolbar-zoom">
        <Slider
          value={pxPerSecond}
          spec={ZOOM_SPEC}
          ariaLabel={t("timeline.zoom")}
          onChange={(pps) => onZoom(pps, false)}
        />
      </span>
      <IconButton
        icon={ZoomIn}
        label={t("timeline.zoomIn")}
        shortcut="Mod++"
        onClick={() => onZoom(zoomTarget() * 1.5, true)}
      />
    </div>
  );
}

/** Liegt ein Clip unter dem Abspielkopf? (Teilen möglich) */
function useCanSplit(): boolean {
  const tracks = useEditor((s) => selectRootSequence(s).tracks);
  // Nur das Ergebnis abonnieren: beim Abspielen zeichnet die Leiste nicht 60×/s neu.
  return useTransport((s) =>
    tracks.some((tr) =>
      tr.clips.some((c) => c.start < s.playhead && c.start + c.duration > s.playhead),
    ),
  );
}
