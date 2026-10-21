import type { Track } from "@vx/shared-types";
import { Blend } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { updateTransition } from "../../editor/commands/transitions";
import { useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { useTransitionDrag } from "../../editor/transition-drag";
import { effectManifest } from "../../engine/effects";

/**
 * Dauer am Rand des Blocks ziehen: der Übergang sitzt mittig auf dem Schnitt, also ändert jeder
 * Pixel nach außen die Dauer um zwei Pixel. Ein Ziehen = ein Undo-Schritt.
 */
function startResize(
  e: React.PointerEvent,
  id: string,
  duration: number,
  edge: "start" | "end",
  toX: (flicks: number) => number,
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const pxPerFlick = toX(FLICKS_PER_SECOND) / FLICKS_PER_SECOND;
  const startX = e.clientX;
  const { project, dispatch, endGesture } = useEditor.getState();
  useUi.getState().setSelectedTransition(id);
  const move = (ev: PointerEvent) => {
    const dx = (ev.clientX - startX) * (edge === "end" ? 1 : -1);
    const next = duration + (2 * dx) / pxPerFlick;
    dispatch(updateTransition(project.rootSequenceId, id, { duration: next }, "resize"));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    endGesture();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** Mindestbreite des Übergangs-Blocks (Bildschirm-Pixel), damit er greifbar bleibt. */
const MIN_PX = 14;

/**
 * Übergänge einer Videospur: Block mittig auf dem Schnitt, so breit wie seine Dauer. Klick wählt
 * ihn (Inspector zeigt Art, Dauer, Parameter; Entf entfernt).
 */
export function TransitionMarks({ track, toX }: { track: Track; toX(flicks: number): number }) {
  const { i18n } = useTranslation();
  const selected = useUi((s) => s.selectedTransition);
  const drop = useTransitionDrag((s) => s.cut);
  return (
    <>
      {drop && drop.trackId === track.id && (
        <span className="transition-drop" style={{ left: toX(drop.at) }} />
      )}
      {track.transitions.map((tr) => {
        const from = track.clips.find((c) => c.id === tr.fromClipId);
        if (!from) return null;
        const cut = from.start + from.duration;
        const start =
          tr.alignment === "center"
            ? cut - Math.floor(tr.duration / 2)
            : tr.alignment === "start"
              ? cut
              : cut - tr.duration;
        const width = Math.max(MIN_PX, toX(tr.duration));
        const left = toX(start) + (toX(tr.duration) - width) / 2;
        const label = effectManifest(tr.effect.effectId).label;
        return (
          <button
            key={tr.id}
            type="button"
            className={["transition-mark", tr.id === selected ? "is-selected" : ""]
              .join(" ")
              .trim()}
            style={{ left, width }}
            title={i18n.language.startsWith("de") ? label.de : label.en}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useUi.getState().setSelectedTransition(tr.id);
            }}
          >
            <Blend size={11} strokeWidth={2} aria-hidden />
            {(["start", "end"] as const).map((edge) => (
              <span
                key={edge}
                className={`transition-mark__edge transition-mark__edge--${edge}`}
                onPointerDown={(e) => startResize(e, tr.id, tr.duration, edge, toX)}
              />
            ))}
          </button>
        );
      })}
    </>
  );
}
