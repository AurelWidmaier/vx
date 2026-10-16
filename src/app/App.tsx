import "./i18n";
import "../panels";
import { useJobEvents } from "../engine/jobs";
import { AppShell } from "./AppShell";
import { DragGhost } from "./DragGhost";
import { HomeScreen } from "./HomeScreen";
import { useUi } from "./ui-store";
import { useCloseGuard } from "./useCloseGuard";
import { useFileDrop } from "./useFileDrop";
import { useShortcuts } from "./useShortcuts";

export function App() {
  useShortcuts();
  useCloseGuard();
  useFileDrop();
  useJobEvents();
  const view = useUi((s) => s.view);
  return view === "home" ? (
    <HomeScreen />
  ) : (
    <>
      <AppShell />
      <DragGhost />
    </>
  );
}
