import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { layoutStorage } from "./layout";
import { PanelFrame } from "./PanelFrame";

/** Standardaufteilung des Farb-Workspace in Prozent. */
const COLOR_LAYOUT = {
  main: { top: 72, clips: 28 },
  top: { "color-stills": 14, preview: 38, "color-scopes": 20, "color-grading": 28 },
} as const;

/**
 * Farb-Workspace: links Referenzbilder, Mitte großer Player, daneben Scopes, rechts das
 * Grading-Panel, unten Clip-Streifen mit kompakter Timeline. Panels kommen aus der Panel-Registry;
 * Größen werden eigens für diesen Arbeitsbereich gemerkt (nur nach Nutzerbedienung).
 */
export function ColorShell() {
  const main = useDefaultLayout({
    id: "vx.layout.color.main.v1",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  const top = useDefaultLayout({
    id: "vx.layout.color.top.v1",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  return (
    <Group
      orientation="vertical"
      className="app-shell__workspace"
      defaultLayout={main.defaultLayout}
      onLayoutChanged={main.onLayoutChanged}
    >
      <Panel id="color-top" defaultSize={`${COLOR_LAYOUT.main.top}%`} minSize="280px">
        <Group
          orientation="horizontal"
          defaultLayout={top.defaultLayout}
          onLayoutChanged={top.onLayoutChanged}
        >
          <Panel
            id="color-stills"
            defaultSize={`${COLOR_LAYOUT.top["color-stills"]}%`}
            minSize="140px"
            collapsible
            collapsedSize="0px"
          >
            <PanelFrame panelId="color-stills" />
          </Panel>
          <Separator className="splitter splitter--vertical" />
          <Panel id="preview" defaultSize={`${COLOR_LAYOUT.top.preview}%`} minSize="320px">
            <PanelFrame panelId="preview" />
          </Panel>
          <Separator className="splitter splitter--vertical" />
          <Panel
            id="color-scopes"
            defaultSize={`${COLOR_LAYOUT.top["color-scopes"]}%`}
            minSize="180px"
            collapsible
            collapsedSize="0px"
          >
            <PanelFrame panelId="color-scopes" />
          </Panel>
          <Separator className="splitter splitter--vertical" />
          <Panel
            id="color-grading"
            defaultSize={`${COLOR_LAYOUT.top["color-grading"]}%`}
            minSize="300px"
          >
            <PanelFrame panelId="color-grading" />
          </Panel>
        </Group>
      </Panel>
      <Separator className="splitter splitter--horizontal" />
      <Panel
        id="color-clips"
        defaultSize={`${COLOR_LAYOUT.main.clips}%`}
        minSize="120px"
        collapsible
        collapsedSize="0px"
      >
        <PanelFrame panelId="color-clips" />
      </Panel>
    </Group>
  );
}
