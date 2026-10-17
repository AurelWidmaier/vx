import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
// Inter lokal gebündelt (OFL-1.1): funktioniert offline, gleiche Darstellung auf allen Rechnern.
import "@fontsource-variable/inter";
import "./app/theme.css";
import "./ui/ui.css";
import { useUi } from "./app/ui-store";
import * as exporter from "./editor/export";
import * as mediaImport from "./editor/media-import";
import * as projectActions from "./editor/project-actions";
import { setProjectValidator, useEditor } from "./editor/store";
import { useTransport } from "./editor/transport";
import { loadCore } from "./engine/core";

// Dev-Modus: vx-core prüft nach jedem Befehl alle Invarianten des Projekts.
// Außerdem sind Stores und Aktionen für scripts/cdp-eval.mjs unter `window.__vx` erreichbar.
if (import.meta.env.DEV) {
  Object.assign(window, {
    __vx: {
      editor: useEditor,
      ui: useUi,
      actions: projectActions,
      media: mediaImport,
      transport: useTransport,
      exporter,
    },
  });
  void loadCore().then((core) =>
    setProjectValidator((project) => core.validateProject(JSON.stringify(project))),
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
