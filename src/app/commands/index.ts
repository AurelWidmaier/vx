import { BUILTIN_COMMANDS, DEV_COMMANDS } from "./builtin";
import { registry } from "./registry";
import { loadShortcuts } from "./shortcut-config";

// Meldet die eingebauten Befehle einmal an (Import mit Nebenwirkung, wie die Panels).
registry.registerAll(BUILTIN_COMMANDS);
if (import.meta.env.DEV) registry.registerAll(DEV_COMMANDS);

export { registry } from "./registry";
export { useCommand } from "./useCommand";
export { shortcutFor } from "./keymap-store";

// Danach das gespeicherte Tastenprofil (Standard gilt, bis es geladen ist).
void loadShortcuts();
