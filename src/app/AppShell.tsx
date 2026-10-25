import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { DEFAULT_LAYOUT, layoutStorage, registerGroup, registerPanel } from "./layout";
import { ColorShell } from "./ColorShell";
import { PanelFrame } from "./PanelFrame";
import { TitleBar } from "./TitleBar";
import { useUi } from "./ui-store";

/**
 * Standard-Layout (einfacher Modus): oben Medien | Player | Eigenschaften, unten Timeline.
 * Das Layout kennt nur Panel-IDs; ein konfigurierbares Profi-Layout ersetzt später nur diese Datei.
 * Größen werden pro App gespeichert (nur nach Nutzerbedienung, nicht bei Fenster-Änderungen).
 * Mindestgrößen in Pixeln halten das Layout ab 1366×768 intakt.
 */
export function AppShell() {
  const workspace = useUi((s) => s.workspace);
  return (
    <div className="app-shell">
      <TitleBar />
      {workspace === "color" ? <ColorShell /> : <EditShell />}
    </div>
  );
}

/** Arbeitsbereich Schnitt. */
function EditShell() {
  const main = useDefaultLayout({
    id: "vx.layout.main.v1",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  const top = useDefaultLayout({
    id: "vx.layout.top.v1",
    storage: layoutStorage,
    onlySaveAfterUserInteractions: true,
  });
  return (
    <Group
      orientation="vertical"
      className="app-shell__workspace"
      groupRef={(g) => registerGroup("main", g)}
      defaultLayout={main.defaultLayout}
      onLayoutChanged={main.onLayoutChanged}
    >
      <Panel id="top" defaultSize={`${DEFAULT_LAYOUT.main.top}%`} minSize="280px">
        <Group
          orientation="horizontal"
          groupRef={(g) => registerGroup("top", g)}
          defaultLayout={top.defaultLayout}
          onLayoutChanged={top.onLayoutChanged}
        >
          <Panel
            id="media-pool"
            defaultSize={`${DEFAULT_LAYOUT.top["media-pool"]}%`}
            minSize="240px"
            collapsible
            collapsedSize="0px"
            panelRef={(p) => registerPanel("media-pool", p)}
          >
            <PanelFrame panelId="media-pool" />
          </Panel>
          <Separator className="splitter splitter--vertical" />
          <Panel id="preview" defaultSize={`${DEFAULT_LAYOUT.top.preview}%`} minSize="360px">
            <PanelFrame panelId="preview" />
          </Panel>
          <Separator className="splitter splitter--vertical" />
          <Panel
            id="inspector"
            defaultSize={`${DEFAULT_LAYOUT.top.inspector}%`}
            minSize="300px"
            collapsible
            collapsedSize="0px"
            panelRef={(p) => registerPanel("inspector", p)}
          >
            <PanelFrame panelId="inspector" />
          </Panel>
        </Group>
      </Panel>
      <Separator className="splitter splitter--horizontal" />
      <Panel
        id="timeline"
        defaultSize={`${DEFAULT_LAYOUT.main.timeline}%`}
        minSize="180px"
        collapsible
        collapsedSize="0px"
        panelRef={(p) => registerPanel("timeline", p)}
      >
        <PanelFrame panelId="timeline" />
      </Panel>
    </Group>
  );
}
