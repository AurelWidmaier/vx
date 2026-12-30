import {
  AudioWaveform,
  Expand,
  Magnet,
  Mic,
  Plus,
  Redo2,
  ScanLine,
  ScanEye,
  SeparatorVertical,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
  MousePointer2,
  Scissors,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { CommandButton } from "../../app/commands/CommandButton";
import { useUi } from "../../app/ui-store";
import { useEditor } from "../../editor/store";
import { IconButton } from "../../ui/IconButton";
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
      <span className="toolbar-divider" />
      <CommandButton id="timeline.toolSelect" icon={MousePointer2} label={t("timeline.select")} />
      <CommandButton id="timeline.toolTrim" />
      <CommandButton id="timeline.toolBlade" icon={Scissors} label={t("timeline.bladeTool")} />
      <CommandButton id="timeline.toolHand" />
      <CommandButton id="timeline.toolZoom" />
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
      <CommandButton id="timeline.deleteLeft" watchPlayhead />
      <CommandButton id="timeline.deleteRight" watchPlayhead />
      <CommandButton id="timeline.delete" icon={Trash2} />
      <CommandButton id="timeline.toggleClip" />
      <CommandButton id="clip.crop" />
      <span className="toolbar-divider" />
      <CommandButton id="clip.freezeFrame" watchPlayhead />
      <CommandButton id="clip.reverse" />
      <CommandButton id="clip.flipHorizontal" />
      <CommandButton id="clip.rotate90" />
      <CommandButton id="timeline.addMarker" />
      <CommandButton id="timeline.addKeyframe" />

      <span className="toolbar-spacer" />

      {soon(Mic, "timeline.record")}
      <CommandButton id="timeline.toggleMagnet" icon={Magnet} />
      <CommandButton id="timeline.toggleSnapping" icon={ScanLine} />
      <CommandButton id="timeline.toggleLinked" />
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
