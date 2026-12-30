import { beforeEach, describe, expect, it } from "vitest";
import { setSequenceSize } from "./commands/project";
import { createNewProject, DEFAULT_SETTINGS } from "./new-project";
import { selectIsDirty, selectRootSequence, useEditor } from "./store";

const store = useEditor;

describe("editor store", () => {
  beforeEach(() =>
    store
      .getState()
      .replaceProject(createNewProject("Test", { ...DEFAULT_SETTINGS, width: 1080, height: 1920 })),
  );

  it("changes the project only through dispatch and tracks the dirty flag", () => {
    const seqId = store.getState().project.rootSequenceId;
    expect(selectIsDirty(store.getState())).toBe(false);

    store.getState().dispatch(setSequenceSize(seqId, 1080, 1080));
    expect(selectRootSequence(store.getState()).format.height).toBe(1080);
    expect(selectIsDirty(store.getState())).toBe(true);

    store.getState().markSaved("C:/x.vxproj");
    expect(store.getState().filePath).toBe("C:/x.vxproj");
    expect(selectIsDirty(store.getState())).toBe(false);

    store.getState().undo();
    expect(selectRootSequence(store.getState()).format.height).toBe(1920);
    expect(selectIsDirty(store.getState())).toBe(true); // vom gespeicherten Stand weg-gerückt

    store.getState().redo();
    expect(selectIsDirty(store.getState())).toBe(false); // zurück beim gespeicherten Stand
  });

  it("replaceProject clears history", () => {
    const seqId = store.getState().project.rootSequenceId;
    store.getState().dispatch(setSequenceSize(seqId, 1080, 1080));
    store.getState().replaceProject(createNewProject("Neu"));
    expect(store.getState().history.past).toHaveLength(0);
  });
});
