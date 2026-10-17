import { Download, LayoutPanelLeft, LoaderCircle, Share2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { sequenceDuration } from "../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../editor/store";
import { useJobs } from "../engine/jobs";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { openMenuAt } from "../ui/menu-store";
import { AppMenu } from "./AppMenu";
import { viewMenuEntries } from "./view-menu";
import { ExportDialog } from "./ExportDialog";
import { SaveStatus } from "./SaveStatus";

/** Kopfzeile (36 px): Menü + Speicherstatus | Projektname | Layout, Teilen, Exportieren. */
export function TitleBar() {
  const { t } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const jobCount = useJobs((s) => Object.keys(s.active).length);
  const hasContent = useEditor((s) => sequenceDuration(selectRootSequence(s)) > 0);
  const [exportOpen, setExportOpen] = useState(false);
  return (
    <header className="title-bar">
      <span className="title-bar__left">
        <span className="title-bar__brand">VX</span>
        <AppMenu />
        <SaveStatus />
      </span>
      <span className="title-bar__project">{name}</span>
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
          disabled={!hasContent}
          title={hasContent ? t("export.title") : t("export.empty")}
          onClick={() => setExportOpen(true)}
        >
          {t("app.export")}
        </Button>
      </span>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </header>
  );
}
