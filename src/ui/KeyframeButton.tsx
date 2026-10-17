import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

/** none = nicht animiert · animated = animiert, kein Keyframe am Kopf · on = Keyframe am Kopf. */
export type KeyframeState = "none" | "animated" | "on";

interface KeyframeButtonProps {
  state: KeyframeState;
  hasPrev: boolean;
  hasNext: boolean;
  onToggle(): void;
  onPrev(): void;
  onNext(): void;
  disabled?: boolean;
}

/** Keyframe-Raute mit Sprung zum vorherigen/nächsten Keyframe (‹ ◇ ›). */
export function KeyframeButton({
  state,
  hasPrev,
  hasNext,
  onToggle,
  onPrev,
  onNext,
  disabled,
}: KeyframeButtonProps) {
  const { t } = useTranslation();
  return (
    <span className={["keyframe-nav", disabled ? "is-disabled" : ""].join(" ").trim()}>
      <button
        type="button"
        className="keyframe-nav__arrow"
        aria-label={t("ui.prevKeyframe")}
        disabled={disabled || !hasPrev}
        onClick={onPrev}
      >
        <ChevronLeft size={12} strokeWidth={2} />
      </button>
      <button
        type="button"
        className={`keyframe-nav__diamond keyframe-nav__diamond--${state}`}
        aria-label={t(state === "on" ? "ui.removeKeyframe" : "ui.addKeyframe")}
        aria-pressed={state === "on"}
        disabled={disabled}
        onClick={onToggle}
      >
        <span />
      </button>
      <button
        type="button"
        className="keyframe-nav__arrow"
        aria-label={t("ui.nextKeyframe")}
        disabled={disabled || !hasNext}
        onClick={onNext}
      >
        <ChevronRight size={12} strokeWidth={2} />
      </button>
    </span>
  );
}
