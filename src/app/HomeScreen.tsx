import { FolderOpen, Plus, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { newProject, openProjectAt, openProjectDialog } from "../editor/project-actions";
import { ASPECT_PRESETS, type AspectPreset } from "../editor/new-project";
import { projectIpc, type RecentProject } from "../ipc/project";
import { IconButton } from "../ui/IconButton";

/** Startseite: neues Projekt in einem Format anlegen, Projekt öffnen, zuletzt geöffnete Projekte. */
export function HomeScreen() {
  const { t, i18n } = useTranslation();
  const [recent, setRecent] = useState<RecentProject[]>([]);

  const reload = useCallback(() => {
    projectIpc.listRecent().then(setRecent, (err: unknown) => console.error(err));
  }, []);
  useEffect(reload, [reload]);

  const remove = async (path: string) => {
    await projectIpc.removeRecent(path);
    reload();
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  return (
    <main className="home">
      <header className="home__header">
        <span className="title-bar__brand">VX</span>
      </header>

      <section className="home__section">
        <h2 className="home__heading">{t("home.newProject")}</h2>
        <div className="home__formats">
          {(Object.keys(ASPECT_PRESETS) as AspectPreset[]).map((preset) => {
            const { width, height } = ASPECT_PRESETS[preset];
            return (
              <button
                key={preset}
                type="button"
                className="format-card"
                onClick={() => void newProject(preset)}
              >
                <span
                  className="format-card__shape"
                  style={{ aspectRatio: `${width} / ${height}` }}
                >
                  <Plus size={18} strokeWidth={2} />
                </span>
                <span className="format-card__label">{preset}</span>
                {/* „:“ ist in i18next der Namespace-Trenner, daher 9x16 als Schlüssel. */}
                <span className="format-card__hint">
                  {t(`home.preset.${preset.replace(":", "x")}`)}
                </span>
              </button>
            );
          })}
          <button type="button" className="format-card" onClick={() => void openProjectDialog()}>
            <span className="format-card__shape format-card__shape--open">
              <FolderOpen size={20} strokeWidth={1.75} />
            </span>
            <span className="format-card__label">{t("home.open")}</span>
            <span className="format-card__hint">.vxproj</span>
          </button>
        </div>
      </section>

      <section className="home__section">
        <h2 className="home__heading">{t("home.recent")}</h2>
        {recent.length === 0 ? (
          <p className="home__empty">{t("home.noRecent")}</p>
        ) : (
          <ul className="recent-list">
            {recent.map((p) => (
              <li key={p.path} className={["recent-item", p.missing ? "is-missing" : ""].join(" ")}>
                <button
                  type="button"
                  className="recent-item__open"
                  disabled={p.missing}
                  onClick={() => void openProjectAt(p.path).then((ok) => ok || reload())}
                  title={p.path}
                >
                  <span className="recent-item__name">{p.name}</span>
                  <span className="recent-item__path">{p.path}</span>
                </button>
                <span className="recent-item__date">
                  {p.missing ? (
                    <span className="badge badge--warning">
                      <TriangleAlert size={12} /> {t("home.missing")}
                    </span>
                  ) : (
                    formatDate(p.lastOpened)
                  )}
                </span>
                <IconButton
                  icon={X}
                  label={t("home.removeRecent")}
                  onClick={() => void remove(p.path)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
