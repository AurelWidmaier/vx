import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** So weit springt ein Pfeil (Anteil der sichtbaren Breite). */
const STEP = 0.7;

/**
 * Waagerechte Leiste, die bei zu wenig Platz scrollt: Pfeile links/rechts erscheinen nur, wenn
 * in die Richtung noch etwas verborgen ist (Mausrad scrollt ebenfalls waagerecht).
 */
export function ScrollRow({ className, children }: { className: string; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    // Senkrechtes Mausrad → waagerecht scrollen (die Leiste hat keine sichtbare Scrollbar).
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [measure]);

  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * STEP, behavior: "smooth" });
  };

  return (
    <div className="scroll-row">
      {edges.left && (
        <button
          type="button"
          className="scroll-row__arrow scroll-row__arrow--left"
          aria-label={t("app.scrollLeft")}
          onClick={() => scroll(-1)}
        >
          <ChevronLeft size={14} strokeWidth={2} />
        </button>
      )}
      <div ref={ref} className={className} onScroll={measure}>
        {children}
      </div>
      {edges.right && (
        <button
          type="button"
          className="scroll-row__arrow scroll-row__arrow--right"
          aria-label={t("app.scrollRight")}
          onClick={() => scroll(1)}
        >
          <ChevronRight size={14} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}
