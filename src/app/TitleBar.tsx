import logoUrl from "../assets/vx-studio-logo.svg";
import { Download, LayoutPanelLeft, LoaderCircle, Share2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useEditor } from "../editor/store";
import { useJobs } from "../engine/jobs";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { openMenuAt } from "../ui/menu-store";
import { AppMenu } from "./AppMenu";
import { useCommand } from "./commands";
import { useUi } from "./ui-store";
import { viewMenuEntries } from "./view-menu";
import { ExportDialog } from "./ExportDialog";
import { SaveStatus } from "./SaveStatus";
import { Tabs } from "../ui/Tabs";

/**
 * Kopfzeile (36 px): Menü + Speicherstatus | Projektname + Arbeitsbereich (Schnitt/Farbe) | Layout,
 * Teilen, Exportieren.
 */
export function TitleBar() {
  const { t } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const jobCount = useJobs((s) => Object.keys(s.active).length);
  const exportCommand = useCommand("file.export");
  const exportOpen = useUi((s) => s.exportOpen);
  const setExportOpen = useUi((s) => s.setExportOpen);
  return (
    <header className="title-bar">
      <span className="title-bar__left">
        <span className="title-bar__brand">
          <img src={logoUrl} alt="" className="title-bar__logo" draggable={false} />
          VX Studio
        </span>
        <AppMenu />
        <SaveStatus />
      </span>
      <span className="title-bar__center">
        <span className="title-bar__project">{name}</span>
        <WorkspaceSwitch />
      </span>
      <span className="title-bar__right">
        {jobCount > 0 && (
          <span className="job-indicator" title={t("app.backgroundJobs", { count: jobCount })}>
            <LoaderCircle size={13} className="spin" />
            {jobCount}
          </span>
        )}
        <IconButton
          icon={LayoutPanelLeft}
          label={t("view.layout")}
          onClick={(e) => openMenuAt(e.currentTarget, viewMenuEntries(t))}
        />
        <Button size="sm" icon={Share2} disabled title={t("app.comingSoon")}>
          {t("app.share")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          icon={Download}
          disabled={!exportCommand.enabled}
          title={exportCommand.enabled ? t("export.title") : t("export.empty")}
          onClick={exportCommand.run}
        >
          {t("app.export")}
        </Button>
      </span>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </header>
  );
}

/** Umschalter Schnitt | Farbe – beide Seiten sind Befehle (Tasten frei belegbar). */
function WorkspaceSwitch() {
  const { t } = useTranslation();
  const workspace = useUi((s) => s.workspace);
  const edit = useCommand("workspace.edit");
  const color = useCommand("workspace.color");
  return (
    <Tabs
      className="title-bar__workspace"
      ariaLabel={t("workspace.switch")}
      value={workspace}
      onChange={(v) => (v === "color" ? color.run() : edit.run())}
      items={[
        { value: "edit", label: t("workspace.edit") },
        { value: "color", label: t("workspace.color") },
      ]}
    />
  );
}
