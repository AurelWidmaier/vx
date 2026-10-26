import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useScopes } from "../../engine/scope-settings";

/**
 * Pixel-Sampler (Befehl `scopes.sampler`): solange er an ist, setzt ein Klick bzw. Ziehen im Player
 * den Messpunkt. Die Vorschau liest dort bei jedem Bild den Wert des fertigen Bildes; Scopes zeigen
 * ihn als Marke. Die Marke im Bild bleibt, bis der Sampler ausgeschaltet wird.
 */
export function SamplerOverlay({ canvas }: { canvas: RefObject<HTMLCanvasElement | null> }) {
  const { t } = useTranslation();
  const active = useScopes((s) => s.sampler);
  const sample = useScopes((s) => s.sample);
  const setPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    const c = canvas.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    useScopes.getState().setSamplePoint({
      u: clamp((e.clientX - rect.left) / rect.width),
      v: clamp((e.clientY - rect.top) / rect.height),
    });
  };
  return (
    <>
      {active && (
        <div
          className="sampler-overlay"
          role="button"
          aria-label={t("scopes.samplerHint")}
          title={t("scopes.samplerHint")}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setPoint(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) setPoint(e);
          }}
        />
      )}
      {active && sample && (
        <span
          className="sampler-mark"
          style={{ left: `${sample.u * 100}%`, top: `${sample.v * 100}%` }}
        />
      )}
    </>
  );
}
