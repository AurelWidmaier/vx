import "./i18n";
import "../panels";
import "./commands";
import { useJobEvents } from "../engine/jobs";
import { MenuHost } from "../ui/Menu";
import { ToastHost } from "../ui/Toast";
import { AppShell } from "./AppShell";
import { useAutosave } from "./useAutosave";
import { DragGhost } from "./DragGhost";
import { HomeScreen } from "./HomeScreen";
import { MarkerDialog } from "./MarkerDialog";
import { SpeedPresetNameDialog } from "./SpeedPresetNameDialog";
import { useUserSpeedPresets } from "../editor/user-speed-presets";
import { ShortcutsDialog } from "./ShortcutsDialog";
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
  const shortcutsOpen = useUi((s) => s.shortcutsOpen);
  const markerDialog = useUi((s) => s.markerDialog);
  const presetDialog = useUserSpeedPresets((s) => s.dialog);
  return (
    <>
      <View view={view} />
      {markerDialog && view === "editor" && (
        <MarkerDialog
          focus={markerDialog.focus}
          onClose={() => useUi.getState().setMarkerDialog(null)}
        />
      )}
      {presetDialog && (
        <SpeedPresetNameDialog
          key={JSON.stringify(presetDialog)}
          dialog={presetDialog}
          onClose={() => useUserSpeedPresets.getState().setDialog(null)}
        />
      )}
      {shortcutsOpen && (
        <ShortcutsDialog onClose={() => useUi.getState().setShortcutsOpen(false)} />
      )}
      {/* Ein Menü- und ein Meldungs-Host für die ganze App (Kontextmenüs, Toasts). */}
      <MenuHost />
      <ToastHost />
    </>
  );
}

function View({ view }: { view: ReturnType<typeof useUi.getState>["view"] }) {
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
