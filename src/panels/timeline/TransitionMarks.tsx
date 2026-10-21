import type { Track } from "@vx/shared-types";
import { Blend } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { effectManifest } from "../../engine/effects";

/** Mindestbreite des Übergangs-Blocks (Bildschirm-Pixel), damit er greifbar bleibt. */
const MIN_PX = 14;

/**
 * Übergänge einer Videospur: Block mittig auf dem Schnitt, so breit wie seine Dauer. Klick wählt
 * ihn (Inspector zeigt Art, Dauer, Parameter; Entf entfernt).
 */
export function TransitionMarks({ track, toX }: { track: Track; toX(flicks: number): number }) {
  const { i18n } = useTranslation();
  const selected = useUi((s) => s.selectedTransition);
  return (
    <>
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
          </button>
        );
      })}
    </>
  );
}
