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
import { NameDialog } from "./NameDialog";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { saveTextPreset, useTextPresets } from "../editor/text-presets";
import { saveMotionTemplate, useMotionTemplates } from "../editor/motion-templates";
import { SpeedPresetNameDialog } from "./SpeedPresetNameDialog";
import { renameColorPreset, saveColorPreset, useColorPresets } from "../editor/user-color-presets";
import { useTranslation } from "react-i18next";
import { useUserSpeedPresets } from "../editor/user-speed-presets";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { StyleGuide } from "./StyleGuide";
import { useUi } from "./ui-store";
import { useCloseGuard } from "./useCloseGuard";
import { useFileDrop } from "./useFileDrop";
import { useMediaAccess } from "./useMediaAccess";
import { useCover } from "./useCover";
import { useShortcuts } from "./useShortcuts";
import { useAiBridge } from "../ai/useAiBridge";
import { AiBridgeDialog } from "./AiBridgeDialog";

export function App() {
  const { t } = useTranslation();
  useShortcuts();
  useAiBridge();
  useCloseGuard();
  useAutosave();
  useFileDrop();
  useJobEvents();
  useMediaAccess();
  useCover();
  const view = useUi((s) => s.view);
  const shortcutsOpen = useUi((s) => s.shortcutsOpen);
  const aiBridgeOpen = useUi((s) => s.aiBridgeOpen);
  const markerDialog = useUi((s) => s.markerDialog);
  const projectSettings = useUi((s) => s.projectSettings);
  const presetDialog = useUserSpeedPresets((s) => s.dialog);
  const colorDialog = useColorPresets((s) => s.dialog);
  const textPresetDialog = useTextPresets((s) => s.dialog);
  const motionTemplateDialog = useMotionTemplates((s) => s.dialog);
  return (
    <>
      <View view={view} />
      {markerDialog && view === "editor" && (
        <MarkerDialog
          focus={markerDialog.focus}
          onClose={() => useUi.getState().setMarkerDialog(null)}
        />
      )}
      {projectSettings && (
        <ProjectSettingsDialog
          key={projectSettings}
          mode={projectSettings}
          onClose={() => useUi.getState().setProjectSettings(null)}
        />
      )}
      {presetDialog && (
        <SpeedPresetNameDialog
          key={JSON.stringify(presetDialog)}
          dialog={presetDialog}
          onClose={() => useUserSpeedPresets.getState().setDialog(null)}
        />
      )}
      {colorDialog && (
        <NameDialog
          key={JSON.stringify(colorDialog)}
          title={t(
            colorDialog.mode === "save" ? "colorPresets.saveTitle" : "colorPresets.renameTitle",
          )}
          label={t("speedPresets.nameLabel")}
          initial={colorDialog.mode === "save" ? t("colorPresets.newName") : colorDialog.initial}
          onClose={() => useColorPresets.getState().setDialog(null)}
          onSubmit={(name) =>
            colorDialog.mode === "save"
              ? saveColorPreset(name)
              : renameColorPreset(colorDialog.id, name)
          }
        />
      )}
      {motionTemplateDialog && (
        <NameDialog
          title={t("motion.saveTitle")}
          label={t("speedPresets.nameLabel")}
          initial={t("motion.newName")}
          onClose={() => useMotionTemplates.setState({ dialog: false })}
          onSubmit={(name) => void saveMotionTemplate(name)}
        />
      )}
      {textPresetDialog && (
        <NameDialog
          title={t("textPresets.saveTitle")}
          label={t("speedPresets.nameLabel")}
          initial={t("textPresets.newName")}
          onClose={() => useTextPresets.setState({ dialog: false })}
          onSubmit={saveTextPreset}
        />
      )}
      {shortcutsOpen && (
        <ShortcutsDialog onClose={() => useUi.getState().setShortcutsOpen(false)} />
      )}
      {aiBridgeOpen && <AiBridgeDialog onClose={() => useUi.getState().setAiBridgeOpen(false)} />}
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
