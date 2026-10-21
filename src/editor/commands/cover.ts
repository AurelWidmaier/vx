import type { Cover } from "@vx/shared-types";
import type { EditCommand } from "../command";

/** Titelbild der Sequenz setzen (`null` = keins). Ein Undo-Schritt. */
export function setCover(sequenceId: string, cover: Cover | null): EditCommand {
  return {
    labelKey: "commands.setCover",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      if (cover) seq.cover = cover;
      else delete seq.cover;
    },
  };
}
