import "./i18n";
import "../panels";
import { useJobEvents } from "../engine/jobs";
import { AppShell } from "./AppShell";
import { useAutosave } from "./useAutosave";
import { DragGhost } from "./DragGhost";
import { HomeScreen } from "./HomeScreen";
import { StyleGuide } from "./StyleGuide";
import { useUi } from "./ui-store";
import { useCloseGuard } from "./useCloseGuard";
import { useFileDrop } from "./useFileDrop";
import { useMediaAccess } from "./useMediaAccess";
import { useShortcuts } from "./useShortcuts";

export function App() {
  useShortcuts();
  useCloseGuard();
  useAutosave();
  useFileDrop();
  useJobEvents();
  useMediaAccess();
  const view = useUi((s) => s.view);
  if (view === "styleguide" && import.meta.env.DEV) return <StyleGuide />;
  return view === "home" ? (
    <HomeScreen />
  ) : (
    <>
      <AppShell />
      <DragGhost />
    </>
  );
}
