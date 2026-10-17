import { Component, type ErrorInfo, type ReactNode } from "react";
import { i18n } from "./i18n";

interface State {
  error: Error | null;
}

/**
 * Fängt Fehler beim Zeichnen eines Panels ab. Ohne sie würde React bei einem einzigen Fehler die
 * ganze App abbauen (leeres Fenster) – mit ihr zeigt nur das betroffene Panel eine Meldung.
 * Das Projekt im Store bleibt unberührt und kann gespeichert werden.
 */
export class PanelErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Panel abgestürzt", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="panel-error">
        <p>{i18n.t("app.panelCrashed")}</p>
        <code>{this.state.error.message}</code>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => this.setState({ error: null })}
        >
          {i18n.t("app.retry")}
        </button>
      </div>
    );
  }
}
