import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
import "./app/theme.css";
import { setProjectValidator } from "./editor/store";
import { loadCore } from "./engine/core";

// Dev-Modus: vx-core prüft nach jedem Befehl alle Invarianten des Projekts.
if (import.meta.env.DEV) {
  void loadCore().then((core) =>
    setProjectValidator((project) => core.validateProject(JSON.stringify(project))),
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
