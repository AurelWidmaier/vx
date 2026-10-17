import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { selectIsDirty, useEditor } from "../editor/store";
import { useJobs } from "../engine/jobs";
import { ExportDialog } from "./ExportDialog";
import { FileMenu } from "./FileMenu";
import { ViewMenu } from "./ViewMenu";
import { sequenceDuration } from "../editor/commands/timeline";
import { selectRootSequence } from "../editor/store";

export function TitleBar() {
  const { t } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const dirty = useEditor(selectIsDirty);
  const jobCount = useJobs((s) => Object.keys(s.active).length);
  const hasContent = useEditor((s) => sequenceDuration(selectRootSequence(s)) > 0);
  const [exportOpen, setExportOpen] = useState(false);
  return (
    <header className="title-bar">
      <span className="title-bar__left">
        <span className="title-bar__brand">VX</span>
        <FileMenu />
        <ViewMenu />
      </span>
      <span className="title-bar__project">
        {name}
        {dirty && (
          <span className="title-bar__dirty" title={t("file.unsaved")}>
            {" "}
            ●
          </span>
        )}
      </span>
      <span className="title-bar__right">
        {jobCount > 0 && (
          <span className="job-indicator" title={t("app.backgroundJobs", { count: jobCount })}>
            <LoaderCircle size={13} className="spin" />
            {jobCount}
          </span>
        )}
        <button
          type="button"
          className="button button--primary"
          disabled={!hasContent}
          title={hasContent ? t("export.title") : t("export.empty")}
          onClick={() => setExportOpen(true)}
        >
          <Download size={14} strokeWidth={2} />
          {t("app.export")}
        </button>
      </span>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </header>
  );
}
