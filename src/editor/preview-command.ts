import type { ProjectFile } from "@vx/shared-types";
import { produce } from "immer";
import type { EditCommand } from "./command";
import { normalizeTransitions } from "./commands/transitions";

/**
 * Projektstand, den ein Befehl ergäbe – nur gerechnet, ohne Undo-Schritt. Ziehvorschauen zeigen damit
 * genau das, was beim Loslassen passiert (gleicher Weg wie `history.execute`).
 */
export function previewCommand(project: ProjectFile, command: EditCommand): ProjectFile {
  return produce(project, (draft) => {
    command.apply(draft);
    for (const seq of Object.values(draft.sequences)) normalizeTransitions(seq);
  });
}
