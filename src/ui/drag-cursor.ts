/** Mauszeiger der Timeline-Gesten (`--cursor-<name>` in theme.css). */
export type DragCursor =
  "trim-start" | "trim-end" | "roll" | "slip" | "slide" | "grabbing" | "copy" | "playhead";

/**
 * Zeiger während einer Geste festhalten: ohne das springt er, sobald die Maus beim Ziehen über ein
 * anderes Element gerät. Rückgabe hebt die Sperre auf.
 */
export function lockCursor(name: DragCursor): () => void {
  const root = document.documentElement;
  root.style.setProperty("--drag-cursor", `var(--cursor-${name})`);
  root.dataset.dragCursor = name;
  return () => {
    root.style.removeProperty("--drag-cursor");
    delete root.dataset.dragCursor;
  };
}
