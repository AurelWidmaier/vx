import "./i18n";
import "../panels";
import { AppShell } from "./AppShell";
import { HomeScreen } from "./HomeScreen";
import { useUi } from "./ui-store";
import { useCloseGuard } from "./useCloseGuard";
import { useShortcuts } from "./useShortcuts";

export function App() {
  useShortcuts();
  useCloseGuard();
  const view = useUi((s) => s.view);
  return view === "home" ? <HomeScreen /> : <AppShell />;
}
