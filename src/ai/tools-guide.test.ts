import { describe, expect, it } from "vitest";
import { runTool } from "./run";

describe("editing guide", () => {
  it("serves the workflow, craft rules and the style section", async () => {
    const r = await runTool("vx_editing_guide", {});
    const text = r.content[0].type === "text" ? r.content[0].text : "";
    expect(r.isError).toBeUndefined();
    expect(text).toContain("## Workflow");
    expect(text).toContain("Safe area");
    expect(text).toContain("## The user's style");
    // Ohne App (Test) gibt es keine gespeicherten Vorgaben.
    expect(text).toContain("vx_save_editing_style");
  });

  it("refuses overly long style notes", async () => {
    const r = await runTool("vx_save_editing_style", { notes: "x".repeat(9000) });
    expect(r.isError).toBe(true);
  });
});
