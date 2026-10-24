import { invoke } from "@tauri-apps/api/core";
import type { Transcript } from "../editor/auto-subtitles";

/** Zustand der lokalen MCP-Schnittstelle (siehe `src-tauri/src/ai_bridge.rs`). */
export interface BridgeStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  token: string;
  url: string;
  error: string | null;
}

/** Werkzeug, wie MCP es in `tools/list` erwartet. */
export interface ToolListing {
  name: string;
  description: string;
  inputSchema: object;
}

/**
 * MCP `CallToolResult`. Bilder gehen nur als Pfad (Cache `ai/`) an Rust; die Brücke bettet sie ein –
 * keine Bilddaten über IPC (Regel 9).
 */
export type ToolContent = { type: "text"; text: string } | { type: "image"; path: string };

export interface CallToolResult {
  content: ToolContent[];
  isError?: boolean;
}

/** Szenenwechsel und Pausen (siehe `crates/vx-media/src/analysis.rs`), Sekunden in Quellzeit. */
export interface MediaAnalysis {
  scenes: number[];
  silences: [number, number][];
}

/** Aufruf eines Werkzeugs (Event `ai-call`). */
export interface AiCall {
  id: number;
  name: string;
  arguments: Record<string, unknown>;
}

export const aiIpc = {
  status: () => invoke<BridgeStatus>("ai_bridge_status"),
  setEnabled: (enabled: boolean) => invoke<BridgeStatus>("ai_bridge_set_enabled", { enabled }),
  newToken: () => invoke<BridgeStatus>("ai_bridge_new_token"),
  setTools: (tools: ToolListing[]) => invoke("ai_set_tools", { tools }),
  reply: (id: number, result: CallToolResult) => invoke("ai_reply", { id, result }),
  /** Quellbilder (Pfade); `times` leer = erstes Bild. */
  mediaFrames: (path: string, key: string, transfer: string, times: number[], width: number) =>
    invoke<string[]>("ai_media_frames", { path, key, transfer, times, width }),
  /** Gerenderte Sequenzbilder (Pfade). */
  sequenceFrames: (json: string, times: number[], width: number) =>
    invoke<string[]>("ai_sequence_frames", { json, times, width }),
  analyzeMedia: (
    path: string,
    key: string,
    hasVideo: boolean,
    hasAudio: boolean,
    duration: number,
  ) => invoke<MediaAnalysis>("ai_analyze_media", { path, key, hasVideo, hasAudio, duration }),
  /** Transkript (whisper.cpp, beim ersten Mal mit Download von Programm + Modell). */
  transcribe: (path: string, key: string, language: string | null) =>
    invoke<Transcript>("ai_transcribe", { path, key, language }),
  whisperReady: () => invoke<boolean>("whisper_ready"),
};

/** Zeile für Claude Code (`claude mcp add`), mit Token im Kopf. */
export function claudeAddCommand(s: BridgeStatus): string {
  return `claude mcp add --transport http vx-studio ${s.url} --header "Authorization: Bearer ${s.token}"`;
}
