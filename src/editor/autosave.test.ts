import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ipc/project", () => ({
  projectIpc: {
    writeAutosave: vi.fn(() => Promise.resolve(null)),
    discardAutosave: vi.fn(() => Promise.resolve(null)),
  },
}));

import { projectIpc } from "../ipc/project";
import { AUTOSAVE_IDLE_MS, AUTOSAVE_MAX_WAIT_MS, flushAutosave, startAutosave } from "./autosave";
import { renameProject } from "./commands/project";
import { createNewProject } from "./new-project";
import { selectIsDirty, useEditor } from "./store";

const write = vi.mocked(projectIpc.writeAutosave);
const discard = vi.mocked(projectIpc.discardAutosave);

function edit(name: string) {
  useEditor.getState().dispatch(renameProject(name));
  useEditor.getState().endGesture();
}

describe("autosave", () => {
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    write.mockClear();
    discard.mockClear();
    useEditor.getState().replaceProject(createNewProject("A"));
    stop = startAutosave();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("saves shortly after the last change", async () => {
    edit("B");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_IDLE_MS - 100);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(write).toHaveBeenCalledTimes(1);
    const [json, path] = write.mock.calls[0];
    expect(JSON.parse(json).name).toBe("B");
    expect(path).toBeNull();
  });

  it("saves at least every MAX_WAIT during continuous work", async () => {
    for (let t = 0; t < AUTOSAVE_MAX_WAIT_MS + 2_000; t += 2_000) {
      edit(`N${t}`);
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a clean project and discards when undone to the saved state", async () => {
    await flushAutosave();
    expect(write).not.toHaveBeenCalled();
    edit("B");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_IDLE_MS);
    expect(write).toHaveBeenCalledTimes(1);
    useEditor.getState().undo();
    expect(selectIsDirty(useEditor.getState())).toBe(false);
    expect(discard).toHaveBeenCalledWith(useEditor.getState().project.id);
  });

  it("treats a restored project as dirty until saved", () => {
    useEditor.getState().replaceProject(createNewProject("R"), "C:/r.vxproj", { dirty: true });
    expect(selectIsDirty(useEditor.getState())).toBe(true);
    useEditor.getState().markSaved("C:/r.vxproj");
    expect(selectIsDirty(useEditor.getState())).toBe(false);
  });
});
