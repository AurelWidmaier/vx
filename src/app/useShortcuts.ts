import { useEffect } from "react";
import { goHome, openProjectDialog, saveProject, saveProjectAs } from "../editor/project-actions";
import { useEditor } from "../editor/store";
import { useUi } from "./ui-store";

function isTextInput(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA"].includes(target.tagName))
  );
}

/** Globale Tastenkürzel. In Textfeldern bleibt das native Undo des Felds aktiv. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
