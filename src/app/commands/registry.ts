import { create } from "zustand";
import { useEditor } from "../../editor/store";
import type { AppCommand, AppContext, CommandId, ShortcutContext } from "./types";

/**
 * Die eine Registry aller App-Befehle. Features melden ihre Befehle hier an (`register`); Menüs,
 * Knöpfe und Tasten lösen sie nur über `execute` aus. Die Registry selbst kennt keine Tasten – das
 * macht die Keymap (`keymap.ts`) mit dem aktiven Profil.
 */
export class CommandRegistry {
  private readonly commands = new Map<CommandId, AppCommand>();
  /** Zähler für die Oberfläche: steigt bei jeder Anmeldung (Liste/Titel neu lesen). */
  readonly version = create<{ n: number }>()(() => ({ n: 0 }));

  register(command: AppCommand): void {
    if (this.commands.has(command.id)) {
      throw new Error(`Befehl "${command.id}" ist bereits registriert`);
    }
    this.commands.set(command.id, command);
    this.version.setState((s) => ({ n: s.n + 1 }));
  }

  /** Mehrere Befehle auf einmal (z. B. alle eines Features). */
  registerAll(commands: readonly AppCommand[]): void {
    for (const c of commands) this.register(c);
  }

  get(id: CommandId): AppCommand | undefined {
    return this.commands.get(id);
  }

  list(): AppCommand[] {
    return [...this.commands.values()];
  }

  isEnabled(id: CommandId, ctx: AppContext = currentContext()): boolean {
    const c = this.commands.get(id);
    return c !== undefined && (c.enabled?.(ctx) ?? true);
  }

  isChecked(id: CommandId, ctx: AppContext = currentContext()): boolean {
    return this.commands.get(id)?.checked?.(ctx) ?? false;
  }

  /**
   * Führt einen Befehl aus, wenn es ihn gibt und er gerade möglich ist. `true` = ausgeführt (dann
   * soll z. B. die Taste nicht weiter wirken).
   */
  execute(id: CommandId, focus: ShortcutContext | null = null): boolean {
    const c = this.commands.get(id);
    const ctx = currentContext(focus);
    if (!c || !(c.enabled?.(ctx) ?? true)) return false;
    const result = c.run(ctx);
    if (result instanceof Promise) {
      result.catch((err: unknown) => console.error(`Befehl ${id} fehlgeschlagen`, err));
    }
    return true;
  }

  /** Nur für Tests. */
  clear(): void {
    this.commands.clear();
    this.version.setState({ n: 0 });
  }
}

/** Lesender Zustand für Befehle (frisch bei jedem Aufruf). */
export function currentContext(focus: ShortcutContext | null = null): AppContext {
  return { editor: useEditor.getState(), focus };
}

export const registry = new CommandRegistry();
