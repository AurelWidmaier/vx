import { Download, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { selectIsDirty, useEditor } from "../editor/store";
import { useJobs } from "../engine/jobs";
import { FileMenu } from "./FileMenu";

export function TitleBar() {
  const { t } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const dirty = useEditor(selectIsDirty);
  const jobCount = useJobs((s) => Object.keys(s.active).length);
  return (
    <header className="title-bar">
      <span className="title-bar__left">
        <span className="title-bar__brand">VX</span>
        <FileMenu />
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
          disabled
          title={t("app.comingSoon")}
        >
          <Download size={14} strokeWidth={2} />
          {t("app.export")}
        </button>
      </span>
    </header>
  );
}
