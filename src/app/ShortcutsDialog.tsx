import { open, save } from "@tauri-apps/plugin-dialog";
import { MoreHorizontal, Plus, RotateCcw, Search, X } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { shortcutsIpc } from "../ipc/shortcuts";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { IconButton } from "../ui/IconButton";
import { KeyBadge } from "../ui/KeyBadge";
import { chordLabels, currentPlatform } from "../ui/keys";
import { openMenuAt } from "../ui/menu-store";
import { Select } from "../ui/Select";
import { Tabs } from "../ui/Tabs";
import { BLOCKED_CHORDS, WARN_CHORDS, chordFromEvent } from "./commands/keymap";
import {
  activeProfile,
  deleteProfile,
  duplicateProfile,
  exportProfile,
  importProfile,
  renameProfile,
  resetAll,
  resetCommand,
  type ShortcutConfig,
} from "./commands/profiles";
import { registry } from "./commands/registry";
import {
  assignChord,
  bindingsOf,
  chordOwner,
  ensureEditable,
  isOverridden,
  matchesQuery,
  removeBinding,
  type ConflictMode,
} from "./commands/shortcut-editor";
import { updateShortcuts, useShortcutConfig } from "./commands/shortcut-config";
import type { AppCommand, CommandCategory } from "./commands/types";

const TABS: readonly { value: CommandCategory; key: string }[] = [
  { value: "timeline", key: "shortcuts.tabTimeline" },
  { value: "player", key: "shortcuts.tabPlayer" },
  { value: "basic", key: "shortcuts.tabBasic" },
  { value: "color", key: "shortcuts.tabColor" },
  { value: "other", key: "shortcuts.tabOther" },
];

/** Gerade aufgenommene Taste: Befehl + ersetzte Belegung (`undefined` = neue hinzufügen). */
interface Recording {
  id: string;
  replace?: number;
}

interface PendingConflict extends Recording {
  chord: string;
  owner: AppCommand;
}

type Notice = { kind: "error" | "warn"; text: string } | null;

/**
 * Kurzbefehle (Vorlage `shortcuts and funtions/095717.png`): Reiter je Kategorie, zweispaltige Liste,
 * Profil rechts oben. Gearbeitet wird auf einem Entwurf – „Speichern“ übernimmt ihn, „Abbrechen“
 * und Esc verwerfen ihn. Eingebaute Profile werden bei der ersten Änderung automatisch kopiert.
 */
export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  const { t, i18n } = useTranslation();
  const saved = useShortcutConfig((s) => s.config);
  const version = registry.version((s) => s.n);
  const [draft, setDraft] = useState<ShortcutConfig>(saved);
  const [tab, setTab] = useState<CommandCategory>("timeline");
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<Recording | null>(null);
  const [pending, setPending] = useState<PendingConflict | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const commands = useMemo(() => {
    void version; // neu lesen, wenn sich Befehle an- oder abmelden
    return registry.list();
  }, [version]);
  const profile = activeProfile(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const chordText = (chord: string) => chordLabels(chord, i18n.language).join("+");
  const title = (c: AppCommand) => t(c.titleKey);

  const visible = commands.filter((c) =>
    query.trim()
      ? matchesQuery(
          query,
          title(c),
          bindingsOf(draft, c).map((b) => chordText(b.chord)),
        )
      : c.category === tab,
  );

  const edit = (change: (c: ShortcutConfig) => ShortcutConfig) =>
    setDraft((d) => change(ensureEditable(d, t("shortcuts.copyName"))));

  const assign = (p: Recording & { chord: string }, mode?: ConflictMode) => {
    const command = registry.get(p.id);
    if (!command) return;
    edit((d) => assignChord(d, commands, command, p.chord, { replace: p.replace, mode }));
    setNotice(
      WARN_CHORDS.has(p.chord)
        ? { kind: "warn", text: t("shortcuts.warn", { key: chordText(p.chord) }) }
        : null,
    );
  };

  const onRecordKey = (e: KeyboardEvent, rec: Recording) => {
    // Tab bleibt Fokuswechsel (sonst käme man nie aus dem Feld heraus).
    if (e.key === "Tab") {
      setRecording(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      setRecording(null);
      return;
    }
    const chord = chordFromEvent(e.nativeEvent, currentPlatform());
    if (!chord) return; // nur Modifier gedrückt – weiter warten
    setRecording(null);
    if (BLOCKED_CHORDS.has(chord)) {
      setNotice({ kind: "error", text: t("shortcuts.blocked", { key: chordText(chord) }) });
      return;
    }
    const command = registry.get(rec.id);
    const owner = command ? chordOwner(draft, commands, command, chord) : null;
    if (owner) {
      setNotice(null);
      setPending({ ...rec, chord, owner });
    } else {
      assign({ ...rec, chord });
    }
  };

  const resolvePending = (mode: ConflictMode | null) => {
    if (pending && mode) assign(pending, mode);
    setPending(null);
  };

  const fileError = (e: unknown) =>
    setNotice({ kind: "error", text: t("shortcuts.fileFailed", { error: String(e) }) });

  const exportFile = async () => {
    const path = await save({
      defaultPath: `${profile.name}.json`,
      filters: [{ name: t("shortcuts.fileFilter"), extensions: ["json"] }],
    });
    if (path) await shortcutsIpc.writeFile(path, exportProfile(profile)).catch(fileError);
  };

  const importFile = async () => {
    const path = await open({
      multiple: false,
      filters: [{ name: t("shortcuts.fileFilter"), extensions: ["json"] }],
    });
    if (typeof path !== "string") return;
    try {
      const next = importProfile(draft, await shortcutsIpc.readFile(path));
      if (next) setDraft(next);
      else setNotice({ kind: "error", text: t("shortcuts.importFailed") });
    } catch (e) {
      fileError(e);
    }
  };

  const profileMenu = (anchor: HTMLElement) =>
    openMenuAt(anchor, [
      {
        label: t("shortcuts.duplicate"),
        onSelect: () => setDraft((d) => duplicateProfile(d, d.activeProfile, profile.name)),
      },
      {
        label: t("shortcuts.rename"),
        disabled: profile.builtIn,
        onSelect: () => setRenaming(profile.name),
      },
      {
        label: t("shortcuts.delete"),
        disabled: profile.builtIn,
        onSelect: () => setDraft((d) => deleteProfile(d, d.activeProfile)),
      },
      { kind: "separator" },
      { label: t("shortcuts.export"), onSelect: () => void exportFile() },
      { label: t("shortcuts.import"), onSelect: () => void importFile() },
    ]);

  const commitRename = () => {
    if (renaming !== null) setDraft((d) => renameProfile(d, d.activeProfile, renaming));
    setRenaming(null);
  };

  return (
    <Dialog
      title={t("shortcuts.title")}
      onClose={onClose}
      width={715}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            className="shortcuts__reset"
            disabled={profile.builtIn || Object.keys(profile.overrides).length === 0}
            onClick={() => setDraft((d) => resetAll(d, d.activeProfile))}
          >
            {t("shortcuts.resetAll")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!dirty}
            onClick={() => {
              void updateShortcuts(() => draft);
              onClose();
            }}
          >
            {t("shortcuts.save")}
          </Button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t("shortcuts.cancel")}
          </Button>
        </>
      }
    >
      <div className="shortcuts__bar">
        <Tabs
          value={tab}
          items={TABS.map((x) => ({ value: x.value, label: t(x.key) }))}
          onChange={(v) => {
            setTab(v);
            setQuery("");
          }}
          variant="segment"
          className="shortcuts__tabs"
          ariaLabel={t("shortcuts.title")}
        />
        <label className="media-search shortcuts__search">
          <Search size={12} strokeWidth={2} aria-hidden />
          <input
            type="search"
            data-autofocus
            value={query}
            placeholder={t("shortcuts.search")}
            aria-label={t("shortcuts.search")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <span className="shortcuts__profile">
          {renaming === null ? (
            <Select
              value={draft.activeProfile}
              options={draft.profiles.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(id) => setDraft((d) => ({ ...d, activeProfile: id }))}
              ariaLabel={t("shortcuts.profile")}
            />
          ) : (
            <input
              className="shortcuts__rename"
              value={renaming}
              aria-label={t("shortcuts.renameLabel")}
              autoFocus
              onChange={(e) => setRenaming(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") {
                  e.stopPropagation(); // nicht den Dialog schließen
                  setRenaming(null);
                }
              }}
            />
          )}
          <IconButton
            icon={MoreHorizontal}
            size="sm"
            label={t("shortcuts.profileActions")}
            onClick={(e) => profileMenu(e.currentTarget)}
          />
        </span>
      </div>

      {profile.builtIn && (
        <p className="shortcuts__hint">{t("shortcuts.readOnlyHint", { name: profile.name })}</p>
      )}

      <div className="shortcuts__list-wrap">
        {visible.length === 0 ? (
          <p className="shortcuts__empty">{t("shortcuts.noResults")}</p>
        ) : (
          <ul className="shortcuts__list">
            {visible.map((c) => (
              <ShortcutRow
                key={c.id}
                command={c}
                title={title(c)}
                draft={draft}
                recording={recording?.id === c.id ? recording : null}
                onRecord={(replace) => {
                  setPending(null);
                  setRecording({ id: c.id, replace });
                }}
                onRecordKey={onRecordKey}
                onCancelRecording={() => setRecording(null)}
                onRemove={(i) => {
                  setRecording(null);
                  edit((d) => removeBinding(d, c, i));
                }}
                onReset={() => setDraft((d) => resetCommand(d, d.activeProfile, c.id))}
              />
            ))}
          </ul>
        )}
      </div>

      {pending && (
        <div className="shortcuts__notice shortcuts__notice--warn" role="alert">
          <span>
            {t("shortcuts.conflict", {
              key: chordText(pending.chord),
              command: title(pending.owner),
            })}
          </span>
          {pending.replace !== undefined && (
            <Button size="sm" variant="secondary" onClick={() => resolvePending("swap")}>
              {t("shortcuts.swap")}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => resolvePending("overwrite")}>
            {t("shortcuts.overwrite")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => resolvePending(null)}>
            {t("shortcuts.cancel")}
          </Button>
        </div>
      )}
      {notice && !pending && (
        <p className={`shortcuts__notice shortcuts__notice--${notice.kind}`} role="status">
          {notice.text}
        </p>
      )}
    </Dialog>
  );
}

function ShortcutRow({
  command,
  title,
  draft,
  recording,
  onRecord,
  onRecordKey,
  onCancelRecording,
  onRemove,
  onReset,
}: {
  command: AppCommand;
  title: string;
  draft: ShortcutConfig;
  recording: Recording | null;
  onRecord(replace?: number): void;
  onRecordKey(e: KeyboardEvent, rec: Recording): void;
  onCancelRecording(): void;
  onRemove(index: number): void;
  onReset(): void;
}) {
  const { t } = useTranslation();
  const bindings = bindingsOf(draft, command);
  const editable = command.bindable !== false;
  const changed = isOverridden(draft, command.id);

  const recorder = (rec: Recording) => (
    <span className="shortcut-row__recorder">
      <button
        type="button"
        className="shortcut-key shortcut-key--recording"
        autoFocus
        onKeyDown={(e) => onRecordKey(e, rec)}
        onBlur={onCancelRecording}
      >
        {t("shortcuts.pressKey")}
      </button>
      {rec.replace !== undefined && (
        // mousedown verhindern: sonst verliert die Aufnahme den Fokus, bevor der Klick ankommt
        <span onMouseDown={(e) => e.preventDefault()}>
          <IconButton
            icon={X}
            size="sm"
            label={t("shortcuts.removeKey")}
            onClick={() => rec.replace !== undefined && onRemove(rec.replace)}
          />
        </span>
      )}
    </span>
  );

  return (
    <li className="shortcut-row">
      <span className="shortcut-row__title">
        {title}
        {changed && (
          <span
            className="shortcut-row__changed"
            title={t("shortcuts.changed")}
            aria-label={t("shortcuts.changed")}
          />
        )}
      </span>
      <span className="shortcut-row__keys">
        {changed && editable && (
          <span className="shortcut-row__hover">
            <IconButton
              icon={RotateCcw}
              size="sm"
              label={t("shortcuts.resetCommand")}
              onClick={onReset}
            />
          </span>
        )}
        {editable && recording?.replace === undefined && (
          <span className="shortcut-row__hover">
            <IconButton
              icon={Plus}
              size="sm"
              label={t("shortcuts.addKey")}
              onClick={() => onRecord()}
            />
          </span>
        )}
        {bindings.map((b, i) =>
          recording?.replace === i ? (
            <span key={i}>{recorder(recording)}</span>
          ) : b.kind === "key" && editable ? (
            <button key={i} type="button" className="shortcut-key" onClick={() => onRecord(i)}>
              <KeyBadge chord={b.chord} />
            </button>
          ) : (
            <span key={i} className="shortcut-key shortcut-key--static">
              <KeyBadge chord={b.chord} />
            </span>
          ),
        )}
        {recording && recording.replace === undefined && recorder(recording)}
        {bindings.length === 0 && !recording && (
          <span className="shortcut-row__none">{t("shortcuts.noKey")}</span>
        )}
      </span>
    </li>
  );
}
