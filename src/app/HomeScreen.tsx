import logoUrl from "../assets/vx-studio-logo.svg";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  Clapperboard,
  FolderOpen,
  House,
  LifeBuoy,
  Plus,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { discardAutosave } from "../editor/autosave";
import { ASPECT_PRESETS, type AspectPreset } from "../editor/new-project";
import {
  newProject,
  openProjectAt,
  openProjectDialog,
  restoreAutosave,
} from "../editor/project-actions";
import { projectIpc, type AutosaveInfo, type RecentProject } from "../ipc/project";
import { formatBytes, formatDuration } from "../ui/format";
import { Tabs } from "../ui/Tabs";

const FORMAT_KEY = "vx.home.format";
const FLICKS_PER_SECOND = 705_600_000;

/** Zuletzt gewähltes Format für neue Projekte (nur Bequemlichkeit, fällt sonst auf 9:16 zurück). */
function loadFormat(): AspectPreset {
  try {
    const v = localStorage.getItem(FORMAT_KEY);
    if (v && v in ASPECT_PRESETS) return v as AspectPreset;
  } catch {
    // Speicher nicht verfügbar → Standard
  }
  return "9:16";
}

/**
 * Startseite (Vorlage 174646.png): Navigation links, großes Banner „Neues Projekt“ mit Formatwahl,
 * Sicherungen nach einem Absturz und die Projekte als Kacheln mit Vorschaubild, Größe und Dauer.
 */
export function HomeScreen() {
  const { t, i18n } = useTranslation();
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [autosaves, setAutosaves] = useState<AutosaveInfo[]>([]);
  const [format, setFormat] = useState<AspectPreset>(loadFormat);
  const [query, setQuery] = useState("");

  const reload = useCallback(() => {
    projectIpc.listRecent().then(setRecent, (err: unknown) => console.error(err));
    projectIpc.listAutosaves().then(setAutosaves, (err: unknown) => console.error(err));
  }, []);
  useEffect(reload, [reload]);

  const chooseFormat = (f: AspectPreset) => {
    setFormat(f);
    try {
      localStorage.setItem(FORMAT_KEY, f);
    } catch {
      // egal: dann gilt beim nächsten Start wieder 9:16
    }
  };
  const discard = async (projectId: string) => {
    await discardAutosave(projectId);
    reload();
  };
  const remove = async (path: string) => {
    await projectIpc.removeRecent(path);
    reload();
  };
  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  const needle = query.trim().toLocaleLowerCase();
  const projects = needle
    ? recent.filter((p) => p.name.toLocaleLowerCase().includes(needle))
    : recent;

  return (
    <main className="home">
      <aside className="home__nav">
        <span className="title-bar__brand home__brand">
          <img src={logoUrl} alt="" className="title-bar__logo" draggable={false} />
          VX Studio
        </span>
        <span className="home__nav-item is-active">
          <House size={14} strokeWidth={2} aria-hidden />
          {t("home.start")}
        </span>
      </aside>

      <div className="home__main">
        <button type="button" className="home__banner" onClick={() => void newProject(format)}>
          <span className="home__banner-plus">
            <Plus size={16} strokeWidth={2.5} />
          </span>
          {t("home.newProject")}
        </button>
        <div className="home__options">
          <span className="home__options-label">{t("home.formatFor")}</span>
          <Tabs
            className="home__format"
            ariaLabel={t("home.formatFor")}
            value={format}
            onChange={chooseFormat}
            items={(Object.keys(ASPECT_PRESETS) as AspectPreset[]).map((p) => ({
              value: p,
              label: p,
            }))}
          />
          {/* „:“ ist in i18next der Namespace-Trenner, daher 9x16 als Schlüssel. */}
          <span className="home__options-hint">{t(`home.preset.${format.replace(":", "x")}`)}</span>
          <button type="button" className="home__open" onClick={() => void openProjectDialog()}>
            <FolderOpen size={14} strokeWidth={2} />
            {t("home.open")}
          </button>
        </div>

        {autosaves.length > 0 && (
          <section className="home__section recovery">
            <h2 className="home__heading">
              <LifeBuoy size={14} /> {t("home.recovery")}
            </h2>
            <p className="home__empty">{t("home.recoveryHint")}</p>
            <ul className="recent-list">
              {autosaves.map((a) => (
                <li key={a.projectId} className="recent-item">
                  <button
                    type="button"
                    className="recent-item__open"
                    onClick={() => void restoreAutosave(a)}
                    title={a.originalPath ?? undefined}
                  >
                    <span className="recent-item__name">{a.name}</span>
                    <span className="recent-item__path">
                      {a.originalPath ?? t("home.neverSaved")}
                    </span>
                  </button>
                  <span className="recent-item__date">{formatDate(a.savedAt)}</span>
                  <span className="recovery__actions">
                    <button
                      type="button"
                      className="button button--primary"
                      onClick={() => void restoreAutosave(a)}
                    >
                      {t("home.restore")}
                    </button>
                    <button
                      type="button"
                      className="button button--secondary"
                      onClick={() => void discard(a.projectId)}
                    >
                      {t("home.discard")}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="home__section">
          <header className="home__projects-head">
            <h2 className="home__heading">{t("home.projects")}</h2>
            {recent.length > 0 && (
              <label className="media-search home__search">
                <Search size={12} strokeWidth={2} aria-hidden />
                <input
                  type="search"
                  value={query}
                  placeholder={t("home.searchProjects")}
                  aria-label={t("home.searchProjects")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            )}
          </header>
          {recent.length === 0 ? (
            <p className="home__empty">{t("home.noRecent")}</p>
          ) : (
            <ul className="project-grid">
              {projects.map((p) => (
                <ProjectTile
                  key={p.path}
                  project={p}
                  locale={i18n.language}
                  onOpen={() => void openProjectAt(p.path).then((ok) => ok || reload())}
                  onRemove={() => void remove(p.path)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

function ProjectTile({
  project: p,
  locale,
  onOpen,
  onRemove,
}: {
  project: RecentProject;
  locale: string;
  onOpen(): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const meta = [
    p.mediaSize !== undefined ? formatBytes(p.mediaSize, locale) : null,
    p.duration !== undefined ? formatDuration(p.duration * FLICKS_PER_SECOND) : null,
  ].filter((x): x is string => x !== null);
  return (
    <li className={["project-tile", p.missing ? "is-missing" : ""].join(" ").trim()}>
      <button
        type="button"
        className="project-tile__open"
        disabled={p.missing}
        onClick={onOpen}
        title={p.path}
      >
        <span className="project-tile__thumb">
          {p.thumbnail ? (
            <img src={convertFileSrc(p.thumbnail)} alt="" draggable={false} />
          ) : (
            <Clapperboard size={22} strokeWidth={1.5} />
          )}
          {p.aspect && <span className="project-tile__aspect">{p.aspect}</span>}
        </span>
        <span className="project-tile__name">{p.name}</span>
        <span className="project-tile__meta">
          {p.missing ? (
            <span className="badge badge--warning">
              <TriangleAlert size={11} /> {t("home.missing")}
            </span>
          ) : (
            meta.join(" | ") || " "
          )}
        </span>
      </button>
      <button
        type="button"
        className="project-tile__remove"
        title={t("home.removeRecent")}
        aria-label={t("home.removeRecent")}
        onClick={onRemove}
      >
        <X size={12} strokeWidth={2.5} />
      </button>
    </li>
  );
}
