import { CircleCheck, Info, TriangleAlert, X, XCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { dismissToast, useToasts, type ToastItem, type ToastKind } from "./toast-store";

const ICONS = { success: CircleCheck, error: XCircle, warning: TriangleAlert, info: Info };
const DEFAULT_MS: Record<ToastKind, number | null> = {
  success: 5000,
  info: 5000,
  warning: 8000,
  error: null,
};

/** Einmal in der App eingebunden. Bildschirmleser lesen Meldungen vor (aria-live). */
export function ToastHost() {
  const items = useToasts((s) => s.items);
  return (
    <div className="toasts" aria-live="polite" aria-relevant="additions">
      {items.map((t) => (
        <ToastView key={t.id} item={t} />
      ))}
    </div>
  );
}

function ToastView({ item }: { item: ToastItem }) {
  const { t } = useTranslation();
  const Icon = ICONS[item.kind];
  const timer = useRef<number | undefined>(undefined);
  const duration = item.duration ?? DEFAULT_MS[item.kind];

  const start = () => {
    if (duration === null) return;
    timer.current = window.setTimeout(() => dismissToast(item.id), duration);
  };
  const pause = () => window.clearTimeout(timer.current);

  useEffect(() => {
    if (duration === null) return;
    timer.current = window.setTimeout(() => dismissToast(item.id), duration);
    return () => window.clearTimeout(timer.current);
  }, [duration, item.id]);

  return (
    <div
      className={`toast toast--${item.kind}`}
      role={item.kind === "error" ? "alert" : "status"}
      onPointerEnter={pause}
      onPointerLeave={start}
    >
      <Icon size={16} strokeWidth={2} className="toast__icon" aria-hidden />
      <div className="toast__text">
        <div className="toast__title">{item.title}</div>
        {item.message && <div className="toast__message">{item.message}</div>}
        {item.action && (
          <button
            type="button"
            className="toast__action"
            onClick={() => {
              item.action?.run();
              dismissToast(item.id);
            }}
          >
            {item.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        className="toast__close"
        aria-label={t("ui.close")}
        onClick={() => dismissToast(item.id)}
      >
        <X size={14} strokeWidth={2} />
      </button>
    </div>
  );
}
