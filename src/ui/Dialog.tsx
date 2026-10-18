import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  title: string;
  /** `undefined` = nicht schließbar (z. B. während eines Exports). */
  onClose?(): void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}

/**
 * Modaler Dialog: Fokus bleibt im Dialog (Tab/Umschalt+Tab kreisen), Esc schließt, beim Schließen
 * kehrt der Fokus zum vorher fokussierten Element zurück. Tasten dahinter sind gesperrt.
 */
export function Dialog({ title, onClose, children, footer, width = 520 }: DialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    // Erstes Eingabeelement bzw. den Dialog selbst fokussieren.
    (
      dialog?.querySelector<HTMLElement>("[data-autofocus]") ??
      dialog?.querySelector<HTMLElement>(".dialog__body " + FOCUSABLE) ??
      dialog
    )?.focus();
    return () => previous?.focus?.();
  }, []);

  // Fällt der Fokus aus dem Dialog (z. B. die fokussierte Zeile wurde gelöscht), landet er auf
  // <body>: Dann würden Tasten die App dahinter steuern und Esc nicht schließen. Abfangen, bevor
  // die globale Tastenzentrale (window) sie sieht; Menüs aus dem Dialog behalten ihre Tasten.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dialog = ref.current;
      const active = document.activeElement;
      if (!dialog || dialog.contains(active) || active?.closest(".menu")) return;
      e.stopPropagation();
      if (e.key === "Escape" && closeRef.current) {
        e.preventDefault();
        closeRef.current();
      } else {
        dialog.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && closeRef.current) {
      e.preventDefault();
      closeRef.current();
    } else if (e.key === "Tab") {
      const nodes = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    // Keine Taste verlässt den Dialog: die globalen Kürzel (Leertaste = Abspielen …) bleiben still.
    e.stopPropagation();
  };

  return createPortal(
    <div className="dialog-backdrop">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="dialog"
        style={{ width: `min(${width}px, calc(100vw - 32px))` }}
        onKeyDown={onKeyDown}
      >
        <header className="dialog__header">
          <h2 id={titleId}>{title}</h2>
          {onClose && (
            <button
              type="button"
              className="icon-button icon-button--sm"
              aria-label={t("ui.close")}
              onClick={onClose}
            >
              <X size={14} strokeWidth={2} />
            </button>
          )}
        </header>
        <div className="dialog__body">{children}</div>
        {footer && <footer className="dialog__footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
