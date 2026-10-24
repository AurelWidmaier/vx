import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { aiIpc, type AiCall } from "../ipc/ai";
import { runTool, toolListings } from "./run";

/**
 * Verbindet die Werkzeuge mit der MCP-Brücke in Rust: meldet die Liste und beantwortet Aufrufe.
 * Aufrufe laufen nacheinander – Claude Code schickt Werkzeuge auch parallel, Bearbeitungen sollen
 * sich aber nicht mitten im Befehl überholen.
 */
export function useAiBridge(): void {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    void aiIpc.setTools(toolListings());
    let queue = Promise.resolve();
    const unlisten = listen<AiCall>("ai-call", ({ payload }) => {
      queue = queue.then(async () => {
        const result = await runTool(payload.name, payload.arguments);
        await aiIpc.reply(payload.id, result);
      });
    });
    return () => void unlisten.then((off) => off());
  }, []);
}
