import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MARKER_COLORS,
  deleteMarkers,
  listMarkers,
  updateMarker,
  type MarkerItem,
  type MarkerRef,
} from "../editor/commands/markers";
import { selectRootSequence, useEditor } from "../editor/store";
import { formatClipDuration } from "../editor/time";
import { useTransport } from "../editor/transport";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { IconButton } from "../ui/IconButton";
import { openMenuAt } from "../ui/menu-store";
import { useUi } from "./ui-store";

const sameRef = (a: MarkerRef | null, b: MarkerRef) =>
  a !== null && a.id === b.id && a.clipId === b.clipId;

/**
 * Marker-Liste: alle Sequenz- und Clip-Marker nach Zeit. Zeit anklicken springt hin; Name und Notiz
 * werden direkt bearbeitet (Tippen in einem Feld = ein Undo-Schritt), Farbe über das Farbfeld.
 */
export function MarkerDialog({ focus, onClose }: { focus: MarkerRef | null; onClose(): void }) {
  const { t } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const items = listMarkers(sequence);
  return (
    <Dialog
      title={t("markers.title")}
      onClose={onClose}
      width={640}
      footer={
        <>
          <span className="marker-list__count">{t("markers.count", { count: items.length })}</span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t("ui.close")}
          </Button>
        </>
      }
    >
      {items.length === 0 ? (
        <p className="marker-list__empty">{t("markers.empty")}</p>
      ) : (
        <ul className="marker-list">
          {items.map((item) => (
            <MarkerRow
              key={`${item.ref.clipId ?? "seq"}:${item.ref.id}`}
              item={item}
              focused={sameRef(focus, item.ref)}
            />
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function MarkerRow({ item, focused }: { item: MarkerItem; focused: boolean }) {
  const { t } = useTranslation();
  const rate = useEditor((s) => selectRootSequence(s).format.frameRate);
  const { marker, ref, at, clip } = item;
  const edit = (patch: Parameters<typeof updateMarker>[2], gesture?: string) => {
    const { project, dispatch } = useEditor.getState();
    dispatch(updateMarker(project.rootSequenceId, ref, patch, gesture));
  };
  const endGesture = () => useEditor.getState().endGesture();
  const origin =
    clip === null
      ? t("markers.onSequence")
      : t("markers.onClip", {
          name:
            clip.type === "media"
              ? (useEditor.getState().project.media[clip.mediaId]?.name ?? "?")
              : clip.type,
        });

  return (
    <li className="marker-row">
      <button
        type="button"
        className="marker-row__swatch"
        style={{ background: `var(--marker-${marker.color})` }}
        aria-label={`${t("markers.color")}: ${t(`markers.colors.${marker.color}`)}`}
        title={t(`markers.colors.${marker.color}`)}
        onClick={(e) =>
          openMenuAt(
            e.currentTarget,
            MARKER_COLORS.map((color) => ({
              label: t(`markers.colors.${color}`),
              checked: color === marker.color,
              onSelect: () => {
                edit({ color });
                useUi.getState().setMarkerColor(color);
              },
            })),
          )
        }
      />
      <button
        type="button"
        className="marker-row__time"
        title={`${t("markers.jump")} · ${origin}`}
        onClick={() => useTransport.getState().setPlayhead(at)}
      >
        {formatClipDuration(at, rate)}
        <span className="marker-row__origin">{origin}</span>
      </button>
      <input
        className="marker-row__input"
        value={marker.label}
        placeholder={t("markers.name")}
        aria-label={t("markers.name")}
        // Doppelklick auf ein Fähnchen öffnet die Liste mit dem Namen dieses Markers im Fokus.
        {...(focused ? { "data-autofocus": "" } : {})}
        ref={(el) => {
          if (focused && el) el.scrollIntoView({ block: "nearest" });
        }}
        onChange={(e) => edit({ label: e.target.value }, "label")}
        onBlur={endGesture}
      />
      <input
        className="marker-row__input"
        value={marker.note}
        placeholder={t("markers.note")}
        aria-label={t("markers.note")}
        onChange={(e) => edit({ note: e.target.value }, "note")}
        onBlur={endGesture}
      />
      <IconButton
        icon={Trash2}
        size="sm"
        label={t("markers.delete")}
        onClick={() => {
          const { project, dispatch } = useEditor.getState();
          dispatch(deleteMarkers(project.rootSequenceId, [ref]));
        }}
      />
    </li>
  );
}
