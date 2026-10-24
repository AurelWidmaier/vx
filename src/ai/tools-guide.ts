import { invoke } from "@tauri-apps/api/core";
import guide from "./editing-guide.md?raw";
import { RichResult, S, str, ToolError, type AiTool } from "./tool";

/**
 * Schnitt-Anleitung für Claude (docs/PLAN-ki-schnitt.md, K5): Ablauf und Handwerksregeln
 * (`editing-guide.md`) plus die Stilvorgaben des Nutzers (App-Konfiguration `editing-style.md`,
 * von Claude gepflegt). Über die Brücke statt als lokaler Skill – so gilt sie in jeder Sitzung.
 */

/** Höchstlänge der Stilvorgaben (bleibt eine kurze Liste, kein Roman). */
const MAX_STYLE = 8000;

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function readStyle(): Promise<string> {
  if (!inTauri()) return "";
  return (await invoke<string | null>("read_editing_style")) ?? "";
}

export const GUIDE_TOOLS: AiTool[] = [
  {
    name: "vx_editing_guide",
    description:
      "Read before your first edit: how to edit in VX Studio (workflow from brief to report, short-form craft rules, motion graphic design rules) plus the user's personal style preferences.",
    inputSchema: S.obj({}),
    run: async () => {
      const style = (await readStyle()).trim();
      const text =
        guide +
        "\n## The user's style\n\n" +
        (style ||
          "No personal preferences saved yet. When the user states one, save it with vx_save_editing_style.") +
        "\n";
      return new RichResult([{ type: "text", text }]);
    },
  },
  {
    name: "vx_save_editing_style",
    description:
      "Save the user's editing preferences (replaces the saved notes): short bullet points such as pace, caption style, brand colours and fonts, things to avoid. Read the current notes with vx_editing_guide first and keep what still applies.",
    inputSchema: S.obj({ notes: S.str("Markdown bullet list with all current preferences.") }, [
      "notes",
    ]),
    run: async (args) => {
      const notes = str(args, "notes").trim();
      if (notes.length > MAX_STYLE) {
        throw new ToolError(`Keep the notes short (at most ${MAX_STYLE} characters).`);
      }
      if (!inTauri()) throw new ToolError("Only available in the VX Studio app.");
      await invoke("write_editing_style", { text: notes + "\n" });
      return { saved: true, characters: notes.length };
    },
  },
];
