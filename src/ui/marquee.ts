/**
 * Auswahlrahmen: mit gedrückter linker Maustaste über eine freie Fläche ziehen wählt alle
 * Elemente, die der Rahmen berührt (Timeline-Clips, Medien-Kacheln). Gemeinsam für alle Listen:
 * der Rahmen liegt als eigenes Element im Container (scrollt mit), die Treffer kommen aus den
 * Element-Rechtecken (`itemSelector` + `data-*`-Kennung).
 */

/** Ab so vielen Pixeln Weg wird aus einem Klick ein Rahmen. */
export const MARQUEE_THRESHOLD = 4;

export interface MarqueeOptions {
  /** Fläche, in der gezogen wird; bekommt den Rahmen als Kind (braucht `position: relative`). */
  container: HTMLElement;
  /** Auswählbare Elemente im Container. */
  itemSelector: string;
  /** Kennung eines Elements (z. B. `el.dataset.clipId`). */
  idOf(el: HTMLElement): string | undefined;
  /** Laufend während des Ziehens: berührte Kennungen (Reihenfolge wie im DOM). */
  onChange(ids: string[]): void;
  /** Rahmen beginnt (Schwelle überschritten), z. B. Abspielkopf zurücksetzen. */
  onStart?(): void;
  /** Losgelassen ohne Rahmen (= Klick). */
  onClick?(): void;
  /** Je Mausbewegung (Rand-Auto-Scroll nachführen). */
  onMove?(clientX: number, clientY: number): void;
  onEnd?(): void;
}

export interface Marquee {
  /** Nach einem Scroll ohne Mausbewegung neu rechnen. */
  refresh(): void;
}

/** Am `pointerdown` (linke Taste) auf freier Fläche aufrufen. */
export function startMarquee(e: PointerEvent, o: MarqueeOptions): Marquee {
  const box = () => o.container.getBoundingClientRect();
  // Startpunkt in Container-Koordinaten (inkl. Scroll), damit der Rahmen beim Auto-Scroll mitwandert.
  const toLocal = (x: number, y: number) => {
    const r = box();
    return { x: x - r.left + o.container.scrollLeft, y: y - r.top + o.container.scrollTop };
  };
  const start = toLocal(e.clientX, e.clientY);
  let last = { x: e.clientX, y: e.clientY };
  let el: HTMLDivElement | null = null;

  const update = () => {
    const cur = toLocal(last.x, last.y);
    const left = Math.min(start.x, cur.x);
    const top = Math.min(start.y, cur.y);
    const width = Math.abs(cur.x - start.x);
    const height = Math.abs(cur.y - start.y);
    if (!el) {
      if (Math.hypot(width, height) < MARQUEE_THRESHOLD) return;
      el = document.createElement("div");
      el.className = "marquee";
      o.container.appendChild(el);
      o.onStart?.();
    }
    Object.assign(el.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    // Treffer in Bildschirm-Koordinaten vergleichen.
    const r = box();
    const sel = {
      left: left + r.left - o.container.scrollLeft,
      top: top + r.top - o.container.scrollTop,
      right: left + width + r.left - o.container.scrollLeft,
      bottom: top + height + r.top - o.container.scrollTop,
    };
    const ids: string[] = [];
    for (const item of o.container.querySelectorAll<HTMLElement>(o.itemSelector)) {
      const b = item.getBoundingClientRect();
      if (b.right < sel.left || b.left > sel.right || b.bottom < sel.top || b.top > sel.bottom) {
        continue;
      }
      const id = o.idOf(item);
      if (id !== undefined && !ids.includes(id)) ids.push(id);
    }
    o.onChange(ids);
  };

  const move = (ev: PointerEvent) => {
    last = { x: ev.clientX, y: ev.clientY };
    update();
    o.onMove?.(ev.clientX, ev.clientY);
  };
  const finish = (ev: PointerEvent | null) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    if (el) el.remove();
    else if (ev) o.onClick?.();
    o.onEnd?.();
  };
  const up = (ev: PointerEvent) => finish(ev);
  const cancel = () => finish(null);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  return { refresh: update };
}
