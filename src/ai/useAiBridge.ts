import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { aiIpc, type AiCall, type CallToolResult } from "../ipc/ai";
import { runTool, toolListings } from "./run";

/**
 * Kurz unter der Zeitgrenze der Brücke (600 s). Ein Aufruf, der nie fertig wird, darf die
 * Warteschlange nicht für alle folgenden blockieren (früher: nach einem Hänger antwortete kein
 * Werkzeug mehr bis zum Neustart).
 */
const CALL_DEADLINE_MS = 580_000;

async function withDeadline(work: Promise<CallToolResult>, name: string): Promise<CallToolResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CallToolResult>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          content: [{ type: "text", text: `${name} did not finish in time in VX Studio.` }],
          isError: true,
        }),
      CALL_DEADLINE_MS,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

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
        const result = await withDeadline(runTool(payload.name, payload.arguments), payload.name);
        // Antwort geht nicht durch: nur melden – die Warteschlange muss weiterlaufen.
        await aiIpc.reply(payload.id, result).catch((err: unknown) => {
          console.error("KI-Antwort nicht gesendet:", err);
        });
      });
    });
    return () => void unlisten.then((off) => off());
  }, []);
}
