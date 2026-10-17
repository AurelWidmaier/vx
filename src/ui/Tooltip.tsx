import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { KeyBadge } from "./KeyBadge";

/** Verzögerung bis zum Erscheinen; wer schon einen Tooltip sieht, bekommt den nächsten sofort. */
const SHOW_DELAY_MS = 450;
const WARM_MS = 600;
let warmUntil = 0;

interface TooltipProps {
  label: string;
  /** Aktuelle Tastenbelegung (plattformneutral, z. B. „Mod+B“). */
  shortcut?: string;
  children: ReactElement<{
    ref?: Ref<HTMLElement>;
    "aria-describedby"?: string;
  }>;
}

/**
 * Tooltip mit optionaler Taste. Erscheint bei Hover (verzögert) und bei Tastatur-Fokus,
 * verschwindet bei Klick, Esc, Scrollen und Verlassen. Liegt im Portal über allem.
 */
export function Tooltip({ label, shortcut, children }: TooltipProps) {
  const id = useId();
  // Als State (nicht Ref), weil das Element auch beim Rendern gebraucht wird (Portal-Position).
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);

  const show = useCallback((immediate: boolean) => {
    window.clearTimeout(timer.current);
    if (immediate || performance.now() < warmUntil) setOpen(true);
    else timer.current = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
  }, []);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen((was) => {
      if (was) warmUntil = performance.now() + WARM_MS;
      return false;
    });
  }, []);

  useEffect(() => {
    const el = anchor;
    if (!el) return;
    const enter = () => show(false);
    const focus = () => {
      if (el.matches(":focus-visible")) show(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", hide);
    el.addEventListener("pointerdown", hide);
    el.addEventListener("focus", focus);
    el.addEventListener("blur", hide);
    el.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.clearTimeout(timer.current);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", hide);
      el.removeEventListener("pointerdown", hide);
      el.removeEventListener("focus", focus);
      el.removeEventListener("blur", hide);
      el.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
    };
  }, [anchor, show, hide]);

  const child = cloneElement(children, {
    ref: setAnchor,
    "aria-describedby": open ? id : undefined,
  });

  return (
    <>
      {child}
      {open &&
        anchor &&
        createPortal(
          <TooltipBubble id={id} anchor={anchor} label={label} shortcut={shortcut} />,
          document.body,
        )}
    </>
  );
}

function TooltipBubble({
  id,
  anchor,
  label,
  shortcut,
}: {
  id: string;
  anchor: HTMLElement;
  label: string;
  shortcut?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Unter dem Element, mittig; passt es nicht, darüber. Seitlich im Fenster halten.
  useLayoutEffect(() => {
    const bubble = ref.current;
    if (!bubble) return;
    const a = anchor.getBoundingClientRect();
    const b = bubble.getBoundingClientRect();
    const gap = 6;
    let top = a.bottom + gap;
    if (top + b.height > window.innerHeight - 4) top = a.top - gap - b.height;
    const left = Math.min(
      Math.max(4, a.left + a.width / 2 - b.width / 2),
      window.innerWidth - b.width - 4,
    );
    setPos({ left, top });
  }, [anchor]);

  return (
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
    >
      <span>{label}</span>
      {shortcut && <KeyBadge chord={shortcut} />}
    </div>
  );
}
