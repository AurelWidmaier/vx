import type { ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import type { EditCommand } from "./command";
import { renameProject, setSequenceSize } from "./commands/project";
import { emptyHistory, execute, HISTORY_LIMIT, redo, seal, undo, type History } from "./history";
import { createNewProject, DEFAULT_SETTINGS } from "./new-project";

function setup() {
  const project = createNewProject("Test", { ...DEFAULT_SETTINGS, width: 1080, height: 1920 });
  return { project, history: emptyHistory(), seq: project.rootSequenceId };
}

/** Ergebnis, das im Test vorhanden sein muss. */
function must<T>(value: T | null): T {
  if (value === null) throw new Error("unerwartet null");
  return value;
}

/** Führt Befehle nacheinander aus; schlägt fehl, wenn einer nichts ändert. */
function run(project: ProjectFile, history: History, ...commands: EditCommand[]) {
  let state = { project, history };
  for (const c of commands) {
    const next = execute(state.project, state.history, c);
    if (!next) throw new Error(`Befehl ${c.labelKey} hat nichts geändert`);
    state = next;
  }
  return state;
}

describe("history", () => {
  it("executes, undoes and redoes a command", () => {
    const { project, history, seq } = setup();
    const after = run(project, history, setSequenceSize(seq, 1920, 1080));
    expect(after.project.sequences[seq].format.width).toBe(1920);
    expect(project.sequences[seq].format.width).toBe(1080); // Original unverändert (immutable)

    const undone = must(undo(after.project, after.history));
    expect(undone.project).toEqual(project);
    expect(undone.history.future).toHaveLength(1);

    const redone = must(redo(undone.project, undone.history));
    expect(redone.project).toEqual(after.project);
  });

  it("does not create a step for commands that change nothing", () => {
    const { project, history, seq } = setup();
    expect(execute(project, history, setSequenceSize(seq, 1080, 1920))).toBeNull();
  });

  it("merges consecutive commands with the same mergeKey into one step", () => {
    const { project, history } = setup();
    const typed = run(
      project,
      history,
      renameProject("A"),
      renameProject("AB"),
      renameProject("ABC"),
    );
    expect(typed.project.name).toBe("ABC");
    expect(typed.history.past).toHaveLength(1);

    const undone = must(undo(typed.project, typed.history));
    expect(undone.project.name).toBe("Test");
    expect(must(redo(undone.project, undone.history)).project.name).toBe("ABC");
  });

  it("starts a new step after seal (end of gesture)", () => {
    const { project, history } = setup();
    const first = run(project, history, renameProject("A"));
    const second = run(first.project, seal(first.history), renameProject("B"));
    expect(second.history.past).toHaveLength(2);
    expect(must(undo(second.project, second.history)).project.name).toBe("A");
  });

  it("drops the redo chain when a new command runs after undo", () => {
    const { project, history, seq } = setup();
    const a = run(project, history, setSequenceSize(seq, 1920, 1080));
    const undone = must(undo(a.project, a.history));
    const b = run(undone.project, undone.history, setSequenceSize(seq, 1080, 1080));
    expect(b.history.future).toHaveLength(0);
    expect(redo(b.project, b.history)).toBeNull();
  });

  it("caps the number of undo steps", () => {
    const { project, seq } = setup();
    let state = { project, history: emptyHistory() };
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      state = run(state.project, state.history, setSequenceSize(seq, 1000 + 2 * (i + 1), 1000));
    }
    expect(state.history.past).toHaveLength(HISTORY_LIMIT);
  });

  it("returns null for undo/redo on empty history", () => {
    const { project, history } = setup();
    expect(undo(project, history)).toBeNull();
    expect(redo(project, history)).toBeNull();
  });
});
