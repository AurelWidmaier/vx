import { Group, Panel, Separator } from "react-resizable-panels";
import { PanelFrame } from "./PanelFrame";
import { TitleBar } from "./TitleBar";

/**
 * Standard-Layout (einfacher Modus): oben Medien | Player | Eigenschaften, unten Timeline.
 * Das Layout kennt nur Panel-IDs; ein konfigurierbares Profi-Layout ersetzt später nur diese Datei.
 */
export function AppShell() {
  return (
    <div className="app-shell">
      <TitleBar />
      <Group orientation="vertical" className="app-shell__workspace">
        <Panel defaultSize="58" minSize="25">
          <Group orientation="horizontal">
            <Panel defaultSize="28" minSize="15">
              <PanelFrame panelId="media-pool" />
            </Panel>
            <Separator className="splitter splitter--vertical" />
            <Panel defaultSize="44" minSize="20">
              <PanelFrame panelId="preview" />
            </Panel>
            <Separator className="splitter splitter--vertical" />
            <Panel defaultSize="28" minSize="15">
              <PanelFrame panelId="inspector" />
            </Panel>
          </Group>
        </Panel>
        <Separator className="splitter splitter--horizontal" />
        <Panel defaultSize="42" minSize="15">
          <PanelFrame panelId="timeline" />
        </Panel>
      </Group>
    </div>
  );
}
