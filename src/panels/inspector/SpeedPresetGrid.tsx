import { Ban, SlidersHorizontal } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  BUILTIN_SPEED_PRESETS,
  CUSTOM_PRESET,
  NONE_PRESET,
  type SpeedPreset,
} from "../../editor/speed-presets";
import {
  deleteUserPreset,
  duplicateUserPreset,
  exportUserPresets,
  importUserPresets,
  useUserSpeedPresets,
} from "../../editor/user-speed-presets";
import { openContextMenu, type MenuEntry } from "../../ui/menu-store";
import { Tooltip } from "../../ui/Tooltip";
import { SpeedTileGraph } from "./SpeedCurveSvg";

interface Item {
  id: string;
  label: string;
  art: ReactNode;
  user?: boolean;
}

/**
 * Vorlagen-Raster der Tempo-Kurven: „Keine“, „Benutzerdefiniert“, mitgelieferte und eigene
 * Vorlagen als 77-px-Kacheln (5 Spalten). Pfeiltasten bewegen den Fokus (Raster), Enter/Leertaste
 * wählt – erst dann entsteht ein Undo-Schritt. Rechtsklick: eigene Vorlagen verwalten.
 */
export function SpeedPresetGrid({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect(id: string): void;
}) {
  const { t } = useTranslation();
  const user = useUserSpeedPresets((s) => s.presets);
  const ref = useRef<HTMLDivElement>(null);
  const graph = (p: SpeedPreset) => <SpeedTileGraph points={p.points} />;
  const items: Item[] = [
    { id: NONE_PRESET, label: t("speedPresets.none"), art: <Ban size={30} strokeWidth={1.5} /> },
    ...BUILTIN_SPEED_PRESETS.map((p) => ({
      id: p.id,
      label: t(`speedPresets.${p.id}`),
      art: p.id === CUSTOM_PRESET ? <SlidersHorizontal size={30} strokeWidth={1.5} /> : graph(p),
    })),
    ...user.map((p) => ({ id: p.id, label: p.name ?? p.id, art: graph(p), user: true })),
  ];
  // Roving tabindex: genau eine Kachel ist per Tab erreichbar (die gewählte).
  const focusIndex = Math.max(
    0,
    items.findIndex((i) => i.id === selected),
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tiles = [...(ref.current?.querySelectorAll<HTMLButtonElement>(".speed-tile") ?? [])];
    const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    // Spalten aus dem Layout (Raster bricht bei schmalem Inspector um).
    const columns = Math.max(1, tiles.filter((b) => b.offsetTop === tiles[0].offsetTop).length);
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    };
    let next = at + (step[e.key] ?? 0);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = tiles.length - 1;
    if (next === at || !(e.key in step || e.key === "Home" || e.key === "End")) return;
    e.preventDefault();
    e.stopPropagation(); // Pfeile sonst = Bild vor/zurück
    tiles[Math.min(tiles.length - 1, Math.max(0, next))].focus();
  };

  const manage: MenuEntry[] = [
    { label: t("speedPresets.import"), onSelect: () => void importUserPresets() },
    {
      label: t("speedPresets.exportAll"),
      disabled: user.length === 0,
      onSelect: () => void exportUserPresets(),
    },
  ];
  const menuFor = (item: Item): MenuEntry[] =>
    item.user
      ? [
          {
            label: t("speedPresets.rename"),
            onSelect: () =>
              useUserSpeedPresets
                .getState()
                .setDialog({ mode: "rename", id: item.id, initial: item.label }),
          },
          { label: t("speedPresets.duplicate"), onSelect: () => duplicateUserPreset(item.id) },
          { label: t("speedPresets.export"), onSelect: () => void exportUserPresets(item.id) },
          { kind: "separator" },
          ...manage,
          { kind: "separator" },
          {
            label: t("speedPresets.delete"),
            danger: true,
            onSelect: () => deleteUserPreset(item.id),
          },
        ]
      : manage;

  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={t("inspector.speedCurve")}
      className="speed-grid"
      onKeyDown={onKeyDown}
      onContextMenu={(e) => openContextMenu(e, manage)}
    >
      {items.map((item, i) => (
        <Tooltip key={item.id} label={item.label}>
          <button
            type="button"
            role="radio"
            aria-checked={item.id === selected}
            aria-label={item.label}
            tabIndex={i === focusIndex ? 0 : -1}
            data-preset={item.id}
            className={["speed-tile", item.id === selected ? "is-selected" : ""].join(" ").trim()}
            onClick={() => onSelect(item.id)}
            onContextMenu={(e) => {
              e.stopPropagation();
              openContextMenu(e, menuFor(item));
            }}
          >
            <span className="speed-tile__art">{item.art}</span>
            <span className="speed-tile__label">{item.label}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
