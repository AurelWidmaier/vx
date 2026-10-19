import { getCurrentWindow } from "@tauri-apps/api/window";
import { useUi } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import { selectRootSequence, useEditor } from "./store";

/** Erster ausgewählter Videoclip (Zuschneiden gilt für genau einen). */
function selectedVideoClip(): string | null {
  const ids = new Set(liveSelection());
  const clip = selectRootSequence(useEditor.getState())
    .tracks.filter((t) => t.kind === "video" && !t.locked)
    .flatMap((t) => t.clips)
    .find((c) => c.type === "media" && ids.has(c.id));
  return clip?.id ?? null;
}

export const canCrop = () => selectedVideoClip() !== null;

/** Zuschneiden-Modus für den ausgewählten Videoclip ein-/ausschalten. */
export function toggleCropMode(): void {
  const ui = useUi.getState();
  ui.setCropClip(ui.cropClip ? null : selectedVideoClip());
}

export function exitCropMode(): void {
  useUi.getState().setCropClip(null);
}

const ZOOM_STEP = 1.25;
const clampZoom = (z: number) => Math.min(8, Math.max(0.25, Math.round(z * 1000) / 1000));

export function zoomPlayer(direction: 1 | -1): void {
  const ui = useUi.getState();
  ui.setPlayerZoom(
    clampZoom(direction > 0 ? ui.playerZoom * ZOOM_STEP : ui.playerZoom / ZOOM_STEP),
  );
}

export function fitPlayer(): void {
  useUi.getState().setPlayerZoom(1);
}

/**
 * Vollbild: der Player füllt das Fenster, das Fenster geht in Vollbild (Tauri). Bewusst nicht über
 * die Fullscreen-API des WebViews – deren Verhalten ist in WebView2/Tauri uneinheitlich.
 */
export function setPlayerFullscreen(on: boolean): void {
  useUi.getState().setPlayerFullscreen(on);
  try {
    void getCurrentWindow()
      .setFullscreen(on)
      .catch(() => undefined);
  } catch {
    // ohne Tauri (Browser-Test): nur die Ansicht wechselt
  }
}

export function togglePlayerFullscreen(): void {
  setPlayerFullscreen(!useUi.getState().playerFullscreen);
}
