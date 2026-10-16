import "./i18n";
import "../panels";
import { AppShell } from "./AppShell";
import { useShortcuts } from "./useShortcuts";

export function App() {
  useShortcuts();
  return <AppShell />;
}
