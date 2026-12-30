import { useUi } from "../app/ui-store";
import type { EditCommand } from "../editor/command";
import { selectRootSequence, useEditor } from "../editor/store";
import type { CallToolResult, ToolListing } from "../ipc/ai";
import { RichResult, S, ToolError, type AiTool, type Args, type ToolContext } from "./tool";
import { BASE_TOOLS } from "./tools";
import { MEDIA_TOOLS } from "./tools-media";
import { MOTION_TOOLS } from "./tools-motion";
import { GUIDE_TOOLS } from "./tools-guide";
import { ZOOM_TOOLS } from "./tools-zoom";
import { CAMERA_TOOLS } from "./tools-camera";
import { SCREEN_TOOLS } from "./tools-screen";
import { PROJECT_TOOLS } from "./tools-project";
import { SFX_TOOLS } from "./tools-sfx";
import { COLOR_TOOLS } from "./tools-color";
import { EDIT_TOOLS } from "./tools-edit";
import { resolveWordTimes } from "./word-time";
import { loadCore } from "../engine/core";

/**
 * Führt Werkzeuge aus. Undo: alle Befehle eines Aufrufs bekommen denselben `mergeKey`
 * (`ai:<group>` bzw. `ai:call:<n>`) → ein Undo-Schritt; ohne `group` wird danach versiegelt, damit
 * der nächste Aufruf ein eigener Schritt ist.
 */

let callCounter = 0;

function context(mergeKey: string): ToolContext {
  return {
    dispatch(command: EditCommand) {
      useEditor.getState().dispatch({ ...command, mergeKey });
    },
    project: () => useEditor.getState().project,
    seq: () => selectRootSequence(useEditor.getState()),
  };
}

const batchTool: AiTool = {
  name: "vx_batch",
  description:
    "Run several VX tools in order as ONE undo step (e.g. a whole rough cut). Stops at the first error; steps done before it stay applied. Returns each result.",
  inputSchema: S.obj(
    {
      operations: {
        type: "array",
        items: {
          type: "object",
          properties: {
            tool: S.str("Tool name, e.g. vx_add_clip."),
            arguments: { type: "object", description: "Arguments of that tool." },
          },
          required: ["tool"],
        },
      },
      group: S.group,
    },
    ["operations"],
  ),
  needsEditor: true,
  async run(args, ctx) {
    if (!Array.isArray(args.operations)) throw new ToolError('"operations" must be a list.');
    const results: unknown[] = [];
    for (const [i, op] of (args.operations as Args[]).entries()) {
      const tool = TOOLS.find((t) => t.name === op.tool);
      if (!tool || tool === batchTool)
        throw new ToolError(`Step ${i + 1}: unknown tool "${String(op.tool)}".`);
      try {
        const r = await runChecked(tool, (op.arguments ?? {}) as Args, ctx);
        // Bilder gehören nicht in eine Sammelantwort – nur deren Texte.
        results.push(
          r instanceof RichResult
            ? r.content.flatMap((c) => (c.type === "text" ? [c.text] : []))
            : r,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new ToolError(
          `Step ${i + 1} (${tool.name}) failed: ${message} (steps before it were applied)`,
        );
      }
    }
    return results;
  },
};

export const TOOLS: AiTool[] = [
  ...GUIDE_TOOLS,
  ...BASE_TOOLS,
  ...EDIT_TOOLS,
  ...MEDIA_TOOLS,
  ...MOTION_TOOLS,
  ...ZOOM_TOOLS,
  ...CAMERA_TOOLS,
  ...SCREEN_TOOLS,
  ...PROJECT_TOOLS,
  ...SFX_TOOLS,
  ...COLOR_TOOLS,
  batchTool,
];

export const toolListings = (): ToolListing[] =>
  TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));

async function runChecked(tool: AiTool, args: Args, ctx: ToolContext): Promise<unknown> {
  if (tool.needsEditor && useUi.getState().view !== "editor") {
    throw new ToolError(
      "No project is open in VX Studio. Use vx_new_project or ask the user to open one.",
    );
  }
  // Der WASM-Kern prüft Skripte und kennt die Einstellungen von Motion Graphics (vx_set_params …).
  await loadCore().catch(() => null);
  return await tool.run(await resolveWordTimes(tool, args, ctx), ctx);
}

/** Ein Aufruf von Claude → MCP-Ergebnis (Fehler als `isError`, damit Claude sie lesen kann). */
export async function runTool(name: string, args: Args): Promise<CallToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return errorResult(`Unknown tool "${name}".`);
  const group = typeof args.group === "string" && args.group !== "" ? args.group : undefined;
  const mergeKey = group ? `ai:${group}` : `ai:call:${++callCounter}`;
  try {
    const result = await runChecked(tool, args, context(mergeKey));
    if (result instanceof RichResult) return { content: result.content };
    return { content: [{ type: "text", text: JSON.stringify(result ?? { ok: true }) }] };
  } catch (err) {
    if (!(err instanceof ToolError)) console.error(`KI-Werkzeug ${name}:`, err);
    return errorResult(err instanceof Error ? err.message : String(err));
  } finally {
    if (!group) useEditor.getState().endGesture();
  }
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
