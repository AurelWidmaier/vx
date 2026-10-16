import type { Command } from "../command";

export function renameProject(name: string): Command {
  return {
    labelKey: "commands.renameProject",
    // Tippen im Namensfeld ergibt einen Undo-Schritt statt einen pro Buchstabe.
    mergeKey: "rename-project",
    apply(draft) {
      if (draft.name === name) return;
      draft.name = name;
    },
  };
}

export function setSequenceSize(sequenceId: string, width: number, height: number): Command {
  return {
    labelKey: "commands.setFormat",
    apply(draft) {
      const format = draft.sequences[sequenceId]?.format;
      if (!format || (format.width === width && format.height === height)) return;
      format.width = width;
      format.height = height;
    },
  };
}
