import { useEffect } from "react";
import { deleteSelectedClips, splitAtPlayhead } from "../editor/clip-actions";
import { goHome, openProjectDialog, saveProject, saveProjectAs } from "../editor/project-actions";
import { sequenceDuration } from "../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../editor/store";
import { frameToFlicks, flicksToFrame } from "../editor/time";
import { useTransport } from "../editor/transport";
import { pause, play, togglePlayback } from "../engine/playback";
import { useTimelineView } from "../panels/timeline/view-store";
import { useUi } from "./ui-store";

function isTextInput(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA"].includes(target.tagName))
  );
}

/** Leertaste Play/Pause, K Pause, L Play, ←/→ ein Bild (mit Umschalt 1 s), Pos1/Ende. */
function handleTransportKey(e: KeyboardEvent): boolean {
  const seq = selectRootSequence(useEditor.getState());
  const rate = seq.format.frameRate;
  const { playhead, setPlayhead } = useTransport.getState();
  const frame = flicksToFrame(playhead, rate, "floor");
  const step = e.shiftKey ? Math.round(rate.num / rate.den) : 1;
  switch (e.key) {
    case " ":
      togglePlayback();
      return true;
    case "k":
    case "K":
      pause();
      return true;
    case "l":
    case "L":
      void play();
      return true;
    case "ArrowLeft":
      pause();
      setPlayhead(frameToFlicks(Math.max(0, frame - step), rate));
      return true;
    case "ArrowRight":
      pause();
      setPlayhead(frameToFlicks(frame + step, rate));
      return true;
    case "Home":
      pause();
      setPlayhead(0);
      return true;
    case "End":
      pause();
      setPlayhead(sequenceDuration(seq));
      return true;
    default:
      return false;
  }
}

/** Globale Tastenkürzel. In Textfeldern bleibt das native Undo des Felds aktiv. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Ein Panel hat die Taste schon behandelt (z. B. Entf im Medienpool).
      if (e.defaultPrevented) return;
      // Dev: Style-Guide (wandert in M2 als Aktion `dev.styleGuide` in die Command-Registry).
      if (import.meta.env.DEV && e.ctrlKey && e.altKey && e.shiftKey && e.code === "KeyG") {
        e.preventDefault();
        const ui = useUi.getState();
        ui.setView(ui.view === "styleguide" ? "home" : "styleguide");
        return;
      }
      const inEditorView = useUi.getState().view === "editor";
      if (
        inEditorView &&
        !isTextInput(e.target) &&
        (e.key === "Delete" || e.key === "Backspace") &&
        deleteSelectedClips(e.shiftKey)
      ) {
        e.preventDefault();
        return;
      }
      // S: Skimming (Vorschauachse) ein/aus.
      if (
        inEditorView &&
        !isTextInput(e.target) &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.code === "KeyS"
      ) {
        e.preventDefault();
        useUi.getState().toggleSkimming();
        return;
      }
      // Umschalt+Z: Timeline an das Fenster anpassen.
      if (
        inEditorView &&
        !isTextInput(e.target) &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.code === "KeyZ"
      ) {
        e.preventDefault();
        useTimelineView.getState().controls?.fit();
        return;
      }
      if (inEditorView && !isTextInput(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (handleTransportKey(e)) {
          e.preventDefault();
          return;
        }
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      const inEditor = useUi.getState().view === "editor";

      // Datei-Kürzel gelten auch in Textfeldern.
      const fileAction =
        key === "o"
          ? openProjectDialog
          : key === "n" && inEditor
            ? goHome
            : key === "s" && inEditor
              ? e.shiftKey
                ? saveProjectAs
                : saveProject
              : null;
      if (fileAction) {
        e.preventDefault();
        void fileAction();
        return;
      }

      if (!inEditor || isTextInput(e.target)) return;
      // Strg +/−: Timeline um den Abspielkopf zoomen. QWERTZ liefert „+“, QWERTY „=“; Ziffernblock
      // ebenso „+“/„−“. Verhindert nebenbei den Seiten-Zoom des WebViews.
      const zoom = ["+", "="].includes(e.key) ? 1.5 : e.key === "-" ? 1 / 1.5 : null;
      if (zoom !== null) {
        e.preventDefault();
        useTimelineView.getState().controls?.zoomBy(zoom);
        return;
      }
      if (key === "b") {
        e.preventDefault();
        splitAtPlayhead();
        return;
      }
      const { undo, redo } = useEditor.getState();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
