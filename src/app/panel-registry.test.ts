import { beforeEach, describe, expect, it } from "vitest";
import { clearPanels, getPanel, listPanels, registerPanel } from "./panel-registry";

const Dummy = () => null;

describe("panel registry", () => {
  beforeEach(clearPanels);

  it("registers and finds panels by id", () => {
    registerPanel({ id: "a", titleKey: "x", component: Dummy });
    expect(getPanel("a").titleKey).toBe("x");
    expect(listPanels()).toHaveLength(1);
  });

  it("rejects duplicate ids", () => {
    registerPanel({ id: "a", titleKey: "x", component: Dummy });
    expect(() => registerPanel({ id: "a", titleKey: "y", component: Dummy })).toThrow();
  });

  it("throws for unknown ids", () => {
    expect(() => getPanel("missing")).toThrow();
  });
});
