import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { rangeOfColor } from "../../editor/hsl";

/**
 * Pipette (Befehl `color.pipette`): liegt über dem Player-Bild, solange sie aktiv ist. Ein Klick liest
 * die Farbe des angezeigten Bildpunkts und wählt den passenden HSL-Bereich; graue Stellen lassen
 * die Wahl unverändert. Danach ist die Pipette wieder aus (Esc bricht ab).
 */
export function PipetteOverlay({ canvas }: { canvas: RefObject<HTMLCanvasElement | null> }) {
  const { t } = useTranslation();
  const active = useUi((s) => s.pipette);
  if (!active) return null;
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const c = canvas.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * c.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * c.height);
    // WebGPU-Canvas über ein 2D-Canvas auslesen (1 Bildpunkt).
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const g = probe.getContext("2d", { willReadFrequently: true });
    if (g && x >= 0 && y >= 0 && x < c.width && y < c.height) {
      g.drawImage(c, x, y, 1, 1, 0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      const range = rangeOfColor(r, gr, b);
      if (range !== null) useUi.getState().setHslRange(range);
    }
    useUi.getState().setPipette(false);
  };
  return (
    <div
      className="pipette-overlay"
      role="button"
      aria-label={t("preview.pipetteHint")}
      title={t("preview.pipetteHint")}
      onPointerDown={pick}
    />
  );
}
