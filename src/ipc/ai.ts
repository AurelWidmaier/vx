import { invoke } from "@tauri-apps/api/core";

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

/** MCP `CallToolResult`. */
export interface CallToolResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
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
};

/** Zeile für Claude Code (`claude mcp add`), mit Token im Kopf. */
export function claudeAddCommand(s: BridgeStatus): string {
  return `claude mcp add --transport http vx-studio ${s.url} --header "Authorization: Bearer ${s.token}"`;
}
