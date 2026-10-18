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
import { CommandButton } from "../../app/commands/CommandButton";
import { useUi } from "../../app/ui-store";
import { useEditor } from "../../editor/store";
import { IconButton } from "../../ui/IconButton";
import { openMenuAt } from "../../ui/menu-store";
import { Slider } from "../../ui/Slider";
import { MAX_ZOOM, MIN_ZOOM, useTimelineView } from "./view-store";

const ZOOM_SPEC = { min: MIN_ZOOM, max: MAX_ZOOM, step: 0.01, scale: "log" } as const;

/**
 * Werkzeugleiste der Timeline (32 px, nackte Strich-Icons). Alle Werkzeuge der Vorlage sind sichtbar;
 * was noch nicht gebaut ist, ist deaktiviert und sagt im Tooltip, dass es später kommt.
 * Die Knöpfe rufen Befehle der Registry auf; die Tasten im Tooltip kommen aus dem aktiven Profil.
 */
export function TimelineToolbar({
  onZoom,
}: {
  /** Zoom um den Abspielkopf auf einen neuen Wert (Pixel pro Sekunde). */
  /** `smooth` = geglättet (Knöpfe); der Schieber folgt der Maus direkt. */
  onZoom(pxPerSecond: number, smooth: boolean): void;
}) {
  const { t } = useTranslation();
  const lastStep = useEditor((s) => s.history.past.at(-1)?.labelKey);
  const nextStep = useEditor((s) => s.history.future[0]?.labelKey);
  const pxPerSecond = useTimelineView((s) => s.pxPerSecond);
  const later = t("app.comingSoon");

  /** Platzhalter: sichtbar, aber ohne Funktion (Tooltip erklärt es). */
  const soon = (icon: LucideIcon, key: string, shortcut?: string) => (
    <IconButton icon={icon} label={`${t(key)} – ${later}`} shortcut={shortcut} disabled />
  );

  return (
    <div className="timeline__toolbar" role="toolbar" aria-label={t("panels.timeline")}>
      <CommandButton id="media.import" icon={Plus} label={t("timeline.add")} />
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
      <CommandButton
        id="edit.undo"
        icon={Undo2}
        label={lastStep ? t("timeline.undoWith", { action: t(lastStep) }) : t("timeline.undo")}
      />
      <CommandButton
        id="edit.redo"
        icon={Redo2}
        label={nextStep ? t("timeline.redoWith", { action: t(nextStep) }) : t("timeline.redo")}
      />
      <span className="toolbar-divider" />
      <CommandButton id="timeline.split" icon={SeparatorVertical} watchPlayhead />
      {soon(ArrowLeftToLine, "timeline.deleteLeft", "Q")}
      {soon(ArrowRightToLine, "timeline.deleteRight", "W")}
      <CommandButton id="timeline.delete" icon={Trash2} />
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
      <CommandButton id="timeline.toggleMagnet" icon={Magnet} />
      <CommandButton id="timeline.toggleSnapping" icon={ScanLine} />
      {soon(Link2, "timeline.linking", "~")}
      <CommandButton id="timeline.toggleSkimming" icon={ScanEye} />
      <WaveformScaleButton />
      <span className="toolbar-divider" />
      <CommandButton id="timeline.fit" icon={Expand} />
      <CommandButton id="timeline.zoomOut" icon={ZoomOut} />
      <span className="toolbar-zoom">
        <Slider
          value={pxPerSecond}
          spec={ZOOM_SPEC}
          ariaLabel={t("timeline.zoom")}
          onChange={(pps) => onZoom(pps, false)}
        />
      </span>
      <CommandButton id="timeline.zoomIn" icon={ZoomIn} />
    </div>
  );
}

/** Tonlinien-Skala: Titel sagt den aktuellen Zustand („dB“ bzw. „linear“). */
function WaveformScaleButton() {
  const { t } = useTranslation();
  const log = useUi((s) => s.waveformLog);
  return (
    <CommandButton
      id="timeline.toggleWaveformScale"
      icon={AudioWaveform}
      label={t(log ? "timeline.waveformLog" : "timeline.waveformLinear")}
    />
  );
}
