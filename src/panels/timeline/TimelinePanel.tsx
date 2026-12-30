import {
  isAdjustmentClip,
  isFxClip,
  isSourceless,
  isStickerClip,
} from "../../editor/commands/timeline";
import type { Marker, Track } from "@vx/shared-types";
import {
  Shapes,
  Ellipsis,
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  LockOpen,
  Music2,
  Type,
  Volume2,
  VolumeX,
  Sparkles,
  Smile,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent,
} from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { isMotionClip } from "../../editor/motion";
import { commandEntry } from "../../app/commands/menu";
import { useUi } from "../../app/ui-store";
import { mainTrack, sequenceDuration } from "../../editor/commands/timeline";
import { renameTrack } from "../../editor/commands/tracks";
import { GHOST_IDS, useMediaDrag } from "../../editor/media-drag";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, formatClipDuration, snapToFrame } from "../../editor/time";
import { markerMenuEntries, openMarkerList } from "../../editor/marker-actions";
import { runOnTrack } from "../../editor/track-actions";
import { usePlayerPreview, useTransport } from "../../editor/transport";
import { usePlayback } from "../../engine/playback";
import { openContextMenu, openMenuAt, type MenuEntry } from "../../ui/menu-store";
import { startEdgeAutoScroll, type EdgeAutoScroll } from "../../ui/edge-auto-scroll";
import { startMarquee } from "../../ui/marquee";
import { withLinked } from "../../editor/commands/clips";
import { IconButton } from "../../ui/IconButton";
import { useClipPreview } from "./clip-drag";
import { isEmbedded } from "../../editor/commands/clips";
import { FloatingClips, TrackContent } from "./TrackContent";
import { lockCursor } from "../../ui/drag-cursor";
import { CoverField } from "./CoverField";
import { TimelineToolbar } from "./TimelineToolbar";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_ANIMATION_MS,
  formatRulerLabel,
  minorTicks,
  pageForPlayhead,
  rulerStep,
  useTimelineView,
  wheelZoomFactor,
  zoomAt,
  zoomToFit,
} from "./view-store";

/**
 * Spaltenaufbau links (gemessen an der Vorlage): Spurkopf 136 px + 1 px Linie + 50 px Vorlauf
 * (dort sitzt das Cover-Feld der Hauptspur). Zeit 0 liegt am Beginn der Spurfläche danach.
 * Muss zu `--track-header-width` und `.track-head` in theme.css passen.
 */
const HEADER_WIDTH = 136;
const LEAD_WIDTH = 50;
const LEFT = HEADER_WIDTH + 1 + LEAD_WIDTH;
/** Beim Öffnen belegt der Inhalt so viel der Breite – das Lineal läuft weit darüber hinaus. */
const OPEN_SHARE = 0.35;
const FIT_SHARE = 0.9;
/** Seitenwechsel: so weit rechts vom linken Rand steht der Kopf danach (und so früh wird geblättert). */
const PAGE_MARGIN_PX = 40;

export function TimelinePanel() {
  const { t } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const projectId = useEditor((s) => s.project.id);
  const pxPerSecond = useTimelineView((s) => s.pxPerSecond);
  const setZoom = useTimelineView((s) => s.setZoom);
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewport = useViewportWidth(scrollRef);

  const main = mainTrack(sequence);
  // Oben die höchsten Ebenen, dann die Hauptspur, darunter Ton. Leer gewordene Spuren entfernt die
  // nächste Clip-Bearbeitung (normalize); neue Spuren entstehen beim Ablegen oder über „…“.
  const visible = [
    ...sequence.tracks.filter((tr) => tr.kind === "video").reverse(),
    ...sequence.tracks.filter((tr) => tr.kind === "audio"),
    // Leere Spuren (gerade über „…“ angelegt) werden gezeichnet; Spuren nur mit eingebettetem Ton nicht.
  ].filter(
    (tr) => tr.id === main?.id || tr.clips.length === 0 || tr.clips.some((c) => !isEmbedded(c)),
  );
  const audioRows = visible.filter((tr) => tr.kind === "audio");
  const videoTracks = sequence.tracks.filter((tr) => tr.kind === "video");
  const trackLabel = (tr: Track) =>
    tr.kind === "video" ? `V${videoTracks.indexOf(tr) + 1}` : `A${audioRows.indexOf(tr) + 1}`;
  const durationSec = sequenceDuration(sequence) / FLICKS_PER_SECOND;
  const contentWidth = Math.max(viewport - LEFT, (durationSec * 3 + 30) * pxPerSecond);
  const toX = useCallback(
    (flicks: number) => (flicks / FLICKS_PER_SECOND) * pxPerSecond,
    [pxPerSecond],
  );
  const isEmpty = durationSec === 0;
  const tool = useUi((s) => s.tool);
  const trackSize = useUi((s) => s.trackSize);

  /**
   * Zoom mit fester Zeit unter einem Ankerpunkt (Maus bzw. Abspielkopf). Zoom und neue
   * Scrollposition gehen in einem Schritt in den View-Store; ins DOM kommt die Position erst nach
   * dem Zeichnen – vorher ist die Fläche beim Hineinzoomen noch zu schmal und der Browser würde sie
   * abschneiden.
   */
  const scrollLeftWanted = useTimelineView((s) => s.scrollLeft);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollLeft !== scrollLeftWanted) el.scrollLeft = scrollLeftWanted;
  }, [pxPerSecond, scrollLeftWanted]);

  // Scrollen (Rad, Leiste, Auto-Scroll, Hand) und Größenänderung → View-Store, sofort.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => useTimelineView.getState().setScroll(el.scrollLeft, el.clientWidth);
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, []);

  /** Anker: Zeit und Bildschirmlage (px ab Spurflächen-Anfang) unter der Maus bzw. dem Kopf. */
  const anchorAt = (clientX?: number) => {
    const el = scrollRef.current;
    const pps = useTimelineView.getState().pxPerSecond;
    if (!el) return { sec: 0, x: 0 };
    const x =
      clientX !== undefined
        ? clientX - el.getBoundingClientRect().left - LEFT
        : (useTransport.getState().playhead / FLICKS_PER_SECOND) * pps - el.scrollLeft;
    return { sec: (el.scrollLeft + x) / pps, x };
  };

  const anchorRef = useRef<{ sec: number; x: number } | null>(null);
  // Glättung: Ziel über ZOOM_ANIMATION_MS anfahren; weitere Rad-Rasten verschieben nur das Ziel.
  const zoomAnim = useRef<{ from: number; to: number; start: number; frame: number } | null>(null);
  useEffect(() => () => cancelAnimationFrame(zoomAnim.current?.frame ?? 0), []);
  const zoomTo = (target: number, anchor: { sec: number; x: number }, smooth: boolean) => {
    const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
    anchorRef.current = anchor;
    if (!smooth) {
      cancelAnimationFrame(zoomAnim.current?.frame ?? 0);
      zoomAnim.current = null;
      setZoom(to, anchor.sec * to - anchor.x);
      return;
    }
    const running = zoomAnim.current;
    const from = useTimelineView.getState().pxPerSecond;
    zoomAnim.current = { from, to, start: performance.now(), frame: running?.frame ?? 0 };
    if (running) return;
    const step = (now: number) => {
      const anim = zoomAnim.current;
      if (!anim) return;
      const t = (now - anim.start) / ZOOM_ANIMATION_MS;
      const pps = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomAt(anim.from, anim.to, t)));
      const a = anchorRef.current ?? anchor;
      setZoom(pps, a.sec * pps - a.x);
      if (t < 1) anim.frame = requestAnimationFrame(step);
      else zoomAnim.current = null;
    };
    zoomAnim.current.frame = requestAnimationFrame(step);
  };
  /** Laufendes Zoom-Ziel (für aufeinanderfolgende Schritte) bzw. der aktuelle Zoom. */
  const zoomTarget = () => zoomAnim.current?.to ?? useTimelineView.getState().pxPerSecond;

  const fit = (share: number, smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    zoomTo(zoomToFit(durationSec, el.clientWidth - LEFT, share), { sec: 0, x: 0 }, smooth);
  };

  // Beim Öffnen eines Projekts und beim ersten Clip: Inhalt auf ≈ 35 % der Breite.
  const hasContent = !isEmpty;
  useEffect(() => {
    if (hasContent) fit(OPEN_SHARE);
    // Nur bei Projektwechsel bzw. leer → gefüllt, nicht bei jeder Bearbeitung.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, hasContent]);

  // Tasten (Strg +/−, Umschalt+Z) erreichen die Timeline über den View-Store.
  const latest = useRef({ zoomTo, zoomTarget, anchorAt, fit });
  useLayoutEffect(() => {
    latest.current = { zoomTo, zoomTarget, anchorAt, fit };
  });
  useEffect(() => {
    useTimelineView.setState({
      controls: {
        zoomBy: (factor) => {
          const { zoomTo, zoomTarget, anchorAt } = latest.current;
          zoomTo(zoomTarget() * factor, anchorAt(), true);
        },
        fit: () => latest.current.fit(FIT_SHARE, true),
      },
    });
    return () => useTimelineView.setState({ controls: null });
  }, []);

  // Seitenwechsel beim Abspielen: läuft der Kopf aus dem Bild, steht er danach wieder links.
  useEffect(
    () =>
      useTransport.subscribe(({ playhead }) => {
        const el = scrollRef.current;
        if (!el || !usePlayback.getState().playing) return;
        const x = (playhead / FLICKS_PER_SECOND) * useTimelineView.getState().pxPerSecond;
        const page = pageForPlayhead(x, el.scrollLeft, el.clientWidth - LEFT, PAGE_MARGIN_PX);
        if (page !== null) el.scrollLeft = page;
      }),
    [],
  );

  // Skimming: Player zeigt das Bild unter der Maus (höchstens einmal pro Bild), Kopf bleibt stehen.
  const skimFrame = useRef(0);
  const skimX = useRef(0);
  const skimTo = (t: number | null) => {
    useTimelineView.setState({ skimAt: t });
    usePlayerPreview.setState({
      frame: t === null ? null : { project: useEditor.getState().project, time: t },
    });
  };
  const stopSkim = () => {
    cancelAnimationFrame(skimFrame.current);
    skimFrame.current = 0;
    if (useTimelineView.getState().skimAt !== null) skimTo(null);
  };
  const onSkim = (e: ReactPointerEvent<HTMLDivElement>) => {
    const busy =
      e.buttons !== 0 ||
      usePlayback.getState().playing ||
      useClipPreview.getState().preview !== null ||
      useMediaDrag.getState().mediaId !== null;
    if (!useUi.getState().skimming || busy) {
      stopSkim();
      return;
    }
    skimX.current = e.clientX;
    skimFrame.current ||= requestAnimationFrame(() => {
      skimFrame.current = 0;
      const el = scrollRef.current;
      if (!el) return;
      const x = skimX.current - el.getBoundingClientRect().left - LEFT + el.scrollLeft;
      const pps = useTimelineView.getState().pxPerSecond;
      if (x < 0) {
        stopSkim(); // über den Spurköpfen
        return;
      }
      // Teilen-Werkzeug über einem Clip: genau die Schnittstelle zeigen (gleiche Rasterung).
      const blade =
        useUi.getState().tool === "blade" ? useTimelineView.getState().bladeHover : null;
      skimTo(blade?.at ?? snapToFrame((x / pps) * FLICKS_PER_SECOND, sequence.format.frameRate));
    });
  };
  // Ausschalten, Abspielen und Bearbeiten: Skimming endet bzw. zeigt sofort den neuen Stand.
  const skimming = useUi((s) => s.skimming);
  useEffect(() => {
    if (!skimming) stopSkim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skimming]);
  useEffect(() => {
    const offPlay = usePlayback.subscribe((st) => st.playing && stopSkim());
    const offEdit = useEditor.subscribe((st, prev) => {
      const t = useTimelineView.getState().skimAt;
      if (st.project !== prev.project && t !== null) skimTo(t);
    });
    return () => {
      offPlay();
      offEdit();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onWheel = (e: WheelEvent) => {
    const el = scrollRef.current;
    if (e.ctrlKey) {
      e.preventDefault();
      zoomTo(zoomTarget() * wheelZoomFactor(e.deltaY), anchorAt(e.clientX), true);
    } else if (e.altKey && el) {
      // Alt+Rad = waagerecht scrollen (Rad allein scrollt senkrecht)
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  /**
   * Klicken/Ziehen im Lineal setzt den Abspielkopf (bildgenau eingerastet). Am Rand scrollt die
   * Timeline mit, der Kopf bleibt dabei unter der Maus.
   */
  const rulerScroll = useRef<EdgeAutoScroll | null>(null);
  const rulerX = useRef(0);
  const seekAt = (ruler: HTMLElement) => {
    const seconds = Math.max(
      0,
      (rulerX.current - ruler.getBoundingClientRect().left) / pxPerSecond,
    );
    useTransport
      .getState()
      .setPlayhead(snapToFrame(seconds * FLICKS_PER_SECOND, sequence.format.frameRate));
  };
  const onRulerPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ruler = e.currentTarget;
    if (e.type === "pointerdown") {
      if (e.button !== 0) return;
      ruler.setPointerCapture(e.pointerId);
      const el = scrollRef.current;
      rulerScroll.current?.stop();
      rulerScroll.current = el ? startEdgeAutoScroll(el, LEFT, () => seekAt(ruler)) : null;
    } else if (!ruler.hasPointerCapture(e.pointerId)) return;
    rulerX.current = e.clientX;
    seekAt(ruler);
    rulerScroll.current?.update(e.clientX, e.clientY);
  };
  const endRulerPointer = () => {
    rulerScroll.current?.stop();
    rulerScroll.current = null;
  };

  /**
   * Klicken/Ziehen auf freie Spurfläche (nicht auf Clips, Spurköpfe, Knöpfe) setzt den Abspielkopf
   * wie das Lineal – überall in der Timeline, nicht nur oben.
   */
  const onLanePointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest(".clip, .track-head, button, input, [role=button]")) return;
    const rows = e.currentTarget;
    const origin = () => rows.getBoundingClientRect().left + LEFT;
    if (e.clientX < origin()) return; // linke Spalte (Spurköpfe, Cover)
    const seek = () =>
      useTransport
        .getState()
        .setPlayhead(
          snapToFrame(
            Math.max(0, (rulerX.current - origin()) / pxPerSecond) * FLICKS_PER_SECOND,
            sequence.format.frameRate,
          ),
        );
    // Klick setzt den Kopf; Ziehen über freie Fläche wird zum Auswahlrahmen (Kopf springt
    // zurück). Strg/Umschalt: Rahmen erweitert die bestehende Auswahl.
    const before = useTransport.getState().playhead;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const base = additive ? useUi.getState().selectedClips : [];
    let framing = false;
    const el = scrollRef.current;
    let marquee: ReturnType<typeof startMarquee> | null = null;
    const auto = el
      ? startEdgeAutoScroll(el, LEFT, () => (framing ? marquee?.refresh() : seek()))
      : null;
    rulerX.current = e.clientX;
    if (!additive) seek();
    marquee = startMarquee(e.nativeEvent, {
      container: rows,
      itemSelector: "[data-clip-id]",
      idOf: (item) => item.dataset.clipId,
      onStart: () => {
        framing = true;
        useTransport.getState().setPlayhead(before);
      },
      onChange: (ids) => {
        const seq = selectRootSequence(useEditor.getState());
        const all = [...new Set([...base, ...ids])];
        useUi.getState().setSelectedClips(withLinked(seq, all, useUi.getState().linked));
      },
      onMove: (x, y) => {
        rulerX.current = x;
        if (!framing && !additive) seek();
        auto?.update(x, y);
      },
      onEnd: () => auto?.stop(),
    });
  };

  /** Hand: mit gedrückter Mitteltaste die Ansicht verschieben (waagerecht und senkrecht). */
  const onPanStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const onLanes = target.closest(".timeline__rows") && !target.closest(".track-head");
    if (e.button === 0 && onLanes && tool === "zoom") {
      e.preventDefault();
      e.stopPropagation();
      zoomTo(zoomTarget() * (e.altKey ? 1 / 1.6 : 1.6), anchorAt(e.clientX), true);
      return;
    }
    if (e.button !== 1 && !(e.button === 0 && onLanes && tool === "hand")) return;
    e.stopPropagation();
    // Sonst startet Chromium seinen eigenen Autoscroll-Modus.
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-panning");
    const start = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    const move = (ev: PointerEvent) => {
      el.scrollLeft = start.left - (ev.clientX - start.x);
      el.scrollTop = start.top - (ev.clientY - start.y);
    };
    const end = () => {
      el.classList.remove("is-panning");
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  return (
    <div className="timeline" data-tool={tool} data-track-size={trackSize}>
      <TimelineToolbar onZoom={(pps, smooth) => zoomTo(pps, anchorAt(), smooth)} />
      <div
        className="timeline__scroll"
        ref={scrollRef}
        onWheel={onWheel}
        // Vor den Clips: Hand- und Zoom-Werkzeug gelten überall auf den Spuren.
        onPointerDownCapture={onPanStart}
        // Mittelklick öffnet sonst den Autoscroll-Kreis von Chromium.
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        data-timeline-scroll=""
        data-lane-left={LEFT}
      >
        <div className="timeline__canvas" style={{ width: LEFT + contentWidth }}>
          <div className="timeline__ruler-row">
            <div className="timeline__corner" style={{ width: LEFT }} />
            <Ruler
              width={contentWidth}
              pxPerSecond={pxPerSecond}
              fps={sequence.format.frameRate.num / sequence.format.frameRate.den}
              markers={sequence.markers}
              onPointerDown={onRulerPointer}
              onPointerMove={onRulerPointer}
              onPointerUp={endRulerPointer}
              onPointerCancel={endRulerPointer}
              onContextMenu={(e) =>
                openContextMenu(e, [
                  commandEntry("timeline.addMarker", t),
                  commandEntry("timeline.addMarkerNewColor", t),
                  { kind: "separator" },
                  commandEntry("timeline.markerList", t),
                ])
              }
            />
          </div>

          <div
            className="timeline__rows"
            data-timeline-lanes=""
            data-px-per-second={pxPerSecond}
            onPointerMove={onSkim}
            onPointerLeave={stopSkim}
            // Vor dem Clip-Handler (der stoppt die Weitergabe): Klick beendet das Skimmen.
            onPointerDownCapture={stopSkim}
            onContextMenu={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest(".clip, .track-head")) return; // eigene Menüs
              openContextMenu(e, timelineMenu(t));
            }}
            onPointerDown={(e) => {
              // Klick ins Leere hebt die Auswahl auf (außer mit Strg/Umschalt) und setzt den
              // Abspielkopf; Ziehen zieht einen Auswahlrahmen (`onLanePointer`).
              const modifier = e.ctrlKey || e.metaKey || e.shiftKey;
              if ((e.target as HTMLElement).closest(".clip") === null && !modifier) {
                useUi.getState().setSelectedClips([]);
              }
              onLanePointer(e);
            }}
          >
            <NewTrackZone className="timeline__space timeline__space--top" width={contentWidth} />
            {visible.map((track) => (
              <TrackRow
                key={track.id}
                track={track}
                label={trackLabel(track)}
                isMain={track.id === main?.id}
                width={contentWidth}
              >
                <TrackContent track={track} toX={toX} />
                {track.id === main?.id && isEmpty && (
                  <span className="track-lane__hint">
                    <Film size={14} strokeWidth={1.5} />
                    {t("timeline.dropHint")}
                  </span>
                )}
              </TrackRow>
            ))}
            <NewTrackZone
              className="timeline__space timeline__space--bottom"
              width={contentWidth}
            />
            <PlayheadGrip toX={toX} scrollRef={scrollRef} />
            <FloatingClips left={LEFT} toX={toX} />
            <NewTrackLine />
          </div>

          <DropIndicator toX={toX} />
          <SnapGuide toX={toX} />
          <SkimLine toX={toX} />
          <PlayheadLine toX={toX} />
        </div>
      </div>
      <GestureTooltip />
    </div>
  );
}

/** Breite des Scrollbereichs (für Lineal-Länge und Einpassen). */
function useViewportWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(1200);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Freiraum über bzw. unter den Spuren; Ablegen hier legt eine neue Spur an. */
function NewTrackZone({ className, width }: { className: string; width: number }) {
  return (
    <div className={className}>
      <div className="track-head track-head--empty" />
      <div className="track-lane track-lane--new" style={{ width }} />
    </div>
  );
}

/** Menü einer Spur („…“ und Rechtsklick auf den Spurkopf): Befehle, ausgeführt für diese Spur. */
function trackMenu(trackId: string, t: TFunction): MenuEntry[] {
  useUi.getState().setTargetTrack(trackId);
  const entry = (id: string, danger = false): MenuEntry => {
    const item = commandEntry(id, t);
    return item.kind === "separator" || item.kind === "submenu"
      ? item
      : { ...item, danger, onSelect: () => runOnTrack(id, trackId) };
  };
  return [
    entry("track.rename"),
    entry("track.toggleLock"),
    entry("track.toggleHidden"),
    entry("track.toggleMute"),
    { kind: "separator" },
    entry("track.addVideo"),
    entry("track.addAudio"),
    { kind: "separator" },
    entry("track.delete", true),
  ];
}

/** Rechtsklick auf freie Timeline-Fläche. */
function timelineMenu(t: TFunction): MenuEntry[] {
  return [
    commandEntry("edit.paste", t),
    commandEntry("timeline.addMarker", t),
    { kind: "separator" },
    commandEntry("timeline.selectLeft", t),
    commandEntry("timeline.selectRight", t),
    { kind: "separator" },
    commandEntry("track.addVideo", t),
    commandEntry("track.addAudio", t),
    {
      kind: "submenu",
      label: t("timeline.trackSize"),
      items: [
        commandEntry("timeline.trackSmall", t),
        commandEntry("timeline.trackMedium", t),
        commandEntry("timeline.trackLarge", t),
      ],
    },
    { kind: "separator" },
    commandEntry("timeline.selectAll", t),
    commandEntry("timeline.fit", t),
  ];
}

/** Spur umbenennen: Feld über dem Spurkopf; Enter/Verlassen übernimmt, Esc bricht ab. */
function TrackNameField({ track }: { track: Track }) {
  const { t } = useTranslation();
  const close = () => {
    useEditor.getState().endGesture();
    useUi.getState().setRenamingTrack(null);
  };
  return (
    <input
      className="track-head__rename"
      defaultValue={track.name}
      aria-label={t("timeline.trackName")}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const { project, dispatch } = useEditor.getState();
        dispatch(renameTrack(project.rootSequenceId, track.id, e.target.value));
      }}
      onBlur={close}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.stopPropagation();
          // Abbrechen: die Umbenennung dieser Geste zurücknehmen (falls schon getippt wurde).
          const { history, undo } = useEditor.getState();
          if (history.past.at(-1)?.mergeKey === `track:${track.id}:name`) undo();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function TrackRow({
  track,
  label,
  isMain,
  width,
  children,
}: {
  track: Track;
  /** Kurzzeichen im Spurkopf: V1, V2 … von unten, A1, A2 … von oben. */
  label: string;
  isMain: boolean;
  width: number;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const LockIcon = track.locked ? Lock : LockOpen;
  const renaming = useUi((s) => s.renamingTrack === track.id);
  const isAudio = track.kind === "audio";
  const TypeIcon = isAudio
    ? Music2
    : track.clips.some(isAdjustmentClip)
      ? Layers
      : track.clips.some(isFxClip)
        ? Sparkles
        : track.clips.some(isStickerClip)
          ? Smile
          : track.clips.some(isMotionClip)
            ? Shapes
            : track.clips.some((c) => c.type === "generator")
              ? Type
              : Film;
  return (
    <div
      className={[
        "track-row",
        isAudio ? "track-row--audio" : "track-row--video",
        // Hauptspur und Spuren mit Ton im Clip brauchen Platz für das Tonband, Spuren nur mit Text,
        // Effekten usw. sind schmal.
        isMain || track.clips.some((c) => c.linkGroup && !isSourceless(c)) ? "has-sound" : "",
        isMain ? "track-row--main" : "",
        !isMain && !isAudio && track.clips.length > 0 && track.clips.every(isSourceless)
          ? "track-row--compact"
          : "",
      ]
        .join(" ")
        .trim()}
    >
      <div className="track-head" onContextMenu={(e) => openContextMenu(e, trackMenu(track.id, t))}>
        <div className="track-head__icons">
          <span
            className="track-head__label"
            aria-label={track.name}
            title={track.name}
            onDoubleClick={() => runOnTrack("track.rename", track.id)}
          >
            {label}
          </span>
          <IconButton
            icon={LockIcon}
            size="sm"
            label={t(track.locked ? "timeline.unlock" : "timeline.lock")}
            active={track.locked}
            onClick={() => runOnTrack("track.toggleLock", track.id)}
          />
          {!isAudio && (
            <IconButton
              icon={track.hidden ? EyeOff : Eye}
              size="sm"
              label={t(track.hidden ? "timeline.show" : "timeline.visible")}
              active={track.hidden}
              onClick={() => runOnTrack("track.toggleHidden", track.id)}
            />
          )}
          <IconButton
            icon={track.muted ? VolumeX : Volume2}
            size="sm"
            label={t(track.muted ? "timeline.unmute" : "timeline.mute")}
            active={track.muted}
            onClick={() => runOnTrack("track.toggleMute", track.id)}
          />
          <IconButton
            icon={Ellipsis}
            size="sm"
            label={t("timeline.more")}
            aria-haspopup="menu"
            onClick={(e) => openMenuAt(e.currentTarget, trackMenu(track.id, t))}
          />
          <span
            className="track-head__name"
            title={track.name}
            onDoubleClick={() => runOnTrack("track.rename", track.id)}
          >
            <TypeIcon size={12} strokeWidth={1.5} aria-hidden />
            <span>{track.name}</span>
          </span>
        </div>
        {renaming && <TrackNameField track={track} />}
        <div className="track-head__divider" />
        <div className="track-head__lead">{isMain && <CoverField />}</div>
      </div>
      <div
        className={[
          "track-lane",
          track.locked ? "is-locked" : "",
          track.hidden ? "is-hidden" : "",
          track.muted ? "is-muted" : "",
        ]
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()}
        data-track-id={track.id}
        data-track-kind={track.kind}
        style={{ width }}
      >
        {children}
      </div>
    </div>
  );
}

function Ruler({
  width,
  pxPerSecond,
  fps,
  markers,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onContextMenu,
}: {
  width: number;
  pxPerSecond: number;
  fps: number;
  markers: readonly Marker[];
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (e: ReactMouseEvent<HTMLDivElement>) => void;
}) {
  const step = rulerStep(pxPerSecond);
  const stepPx = step * pxPerSecond;
  const minors = minorTicks(stepPx);
  // Nur die sichtbaren Striche (plus Rand): bei starkem Zoom hätte eine lange Timeline sonst tausende.
  // Als Indizes abonniert: das Lineal zeichnet nur neu, wenn ein Strich dazukommt oder wegfällt.
  const first = useTimelineView((s) =>
    Math.max(0, Math.floor((s.scrollLeft - RULER_OVERSCAN_PX) / stepPx)),
  );
  const last = useTimelineView((s) =>
    Math.min(
      Math.ceil(width / stepPx),
      Math.ceil((s.scrollLeft + s.viewWidth + RULER_OVERSCAN_PX) / stepPx),
    ),
  );
  const marks: React.ReactNode[] = [];
  for (let i = first; i <= last; i++) {
    marks.push(
      <span key={`M${i}`} className="ruler__major" style={{ left: i * stepPx }}>
        {formatRulerLabel(i * step, step, fps)}
      </span>,
    );
    for (let m = 1; m < minors; m++) {
      marks.push(
        <span
          key={`m${i}-${m}`}
          className="ruler__minor"
          style={{ left: i * stepPx + (m * stepPx) / minors }}
        />,
      );
    }
  }
  return (
    <div
      className="ruler"
      style={{ width }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
    >
      {marks}
      {markers.map((m) => (
        <span
          key={m.id}
          className="ruler__marker"
          style={{
            left: (m.t / FLICKS_PER_SECOND) * pxPerSecond,
            background: `var(--marker-${m.color})`,
          }}
          title={m.label || undefined}
          // Klick springt genau auf den Marker (statt auf die Mausposition im Lineal).
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            useTransport.getState().setPlayhead(m.t);
          }}
          onDoubleClick={() => openMarkerList({ clipId: null, id: m.id })}
          onContextMenu={(e) => {
            e.stopPropagation();
            openContextMenu(e, markerMenuEntries({ clipId: null, id: m.id }, m.color));
          }}
        />
      ))}
    </div>
  );
}

const RULER_OVERSCAN_PX = 300;

/** Anfang des Clips, der beim Loslassen aus dem Medienpool entsteht. */
function DropIndicator({ toX }: { toX: (flicks: number) => number }) {
  const at = useMediaDrag(
    (s) =>
      s.result?.tracks
        .flatMap((t) => t.clips)
        .find((c) => c.id === GHOST_IDS.video || c.id === GHOST_IDS.audio)?.start ?? null,
  );
  if (at === null) return null;
  return <div className="drop-indicator" style={{ left: LEFT + toX(at) }} />;
}

/** Einfügelinie: hier entsteht beim Loslassen eine neue Spur. */
function NewTrackLine() {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const clipY = useClipPreview((s) => s.preview?.newTrackY ?? null);
  const mediaY = useMediaDrag((s) => s.target?.lineY ?? null);
  const [origin, setOrigin] = useState(0);
  useLayoutEffect(() => {
    const top = ref.current?.parentElement?.getBoundingClientRect().top;
    if (mediaY !== null && top !== undefined) setOrigin(top);
  }, [mediaY]);
  const y = clipY ?? (mediaY === null ? null : mediaY - origin);
  if (y === null) return null;
  return (
    <div ref={ref} className="new-track-line" style={{ left: LEFT, top: y }}>
      <span>{t("timeline.newTrack")}</span>
    </div>
  );
}

/** Abspielkopf auch zwischen den Clips greifbar (unter ihnen, damit Clips anklickbar bleiben). */
function PlayheadGrip({
  toX,
  scrollRef,
}: {
  toX: (flicks: number) => number;
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const playhead = useTransport((s) => s.playhead);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (e.button !== 0 || !el) return;
    e.stopPropagation();
    const unlock = lockCursor("playhead");
    let x = e.clientX;
    const seek = () => {
      const px = x - el.getBoundingClientRect().left - LEFT + el.scrollLeft;
      const seq = selectRootSequence(useEditor.getState());
      const t = (px / useTimelineView.getState().pxPerSecond) * FLICKS_PER_SECOND;
      useTransport.getState().setPlayhead(snapToFrame(Math.max(0, t), seq.format.frameRate));
    };
    const auto = startEdgeAutoScroll(el, LEFT, seek);
    const move = (ev: PointerEvent) => {
      x = ev.clientX;
      seek();
      auto.update(ev.clientX, ev.clientY);
    };
    const end = () => {
      auto.stop();
      unlock();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  return (
    <div
      className="playhead-grip"
      style={{ left: LEFT + toX(playhead) }}
      onPointerDown={onPointerDown}
    />
  );
}

/** Hilfslinie beim Ziehen: zeigt, woran gerade eingerastet ist (Alt = frei, keine Linie). */
function SnapGuide({ toX }: { toX: (flicks: number) => number }) {
  const at = useClipPreview((s) => s.preview?.snapAt ?? null);
  if (at === null) return null;
  return <div className="snap-guide" style={{ left: LEFT + toX(at) }} />;
}

/**
 * Skimming: dünne, zurückgenommene Linie an der Mausposition. Im Teilen-Modus gelb-orange und
 * durchgezogen – nur über dem Clip unter der Maus ausgespart, dort zeigt er die gestrichelte Linie.
 */
function SkimLine({ toX }: { toX: (flicks: number) => number }) {
  const at = useTimelineView((s) => s.skimAt);
  const blade = useUi((s) => s.tool === "blade");
  const hoverClip = useTimelineView((s) => s.bladeHover?.clipId ?? null);
  const ref = useRef<HTMLDivElement>(null);
  const [gap, setGap] = useState<{ top: number; bottom: number } | null>(null);

  // Aussparung = senkrechte Lage des Clips relativ zur Linie (gemessen, da Spurhöhen variieren).
  useLayoutEffect(() => {
    const line = ref.current;
    const clipEl = hoverClip
      ? document.querySelector<HTMLElement>(`[data-clip-id="${CSS.escape(hoverClip)}"]`)
      : null;
    if (!blade || !line || !clipEl) {
      setGap(null);
      return;
    }
    const l = line.getBoundingClientRect();
    const c = clipEl.getBoundingClientRect();
    setGap({ top: c.top - l.top, bottom: c.bottom - l.top });
  }, [blade, hoverClip, at]);

  if (at === null) return null;
  const mask = gap
    ? `linear-gradient(to bottom, black ${gap.top}px, transparent ${gap.top}px ${gap.bottom}px, black ${gap.bottom}px)`
    : undefined;
  return (
    <div
      ref={ref}
      className={blade ? "skim-line skim-line--blade" : "skim-line"}
      style={{ left: LEFT + toX(at), maskImage: mask }}
    />
  );
}

/** Neben dem Mauszeiger: Versatz der Geste, beim Trimmen auch die neue Dauer (bildgenau). */
function GestureTooltip() {
  const { t } = useTranslation();
  const preview = useClipPreview((s) => s.preview);
  const rate = useEditor((s) => selectRootSequence(s).format.frameRate);
  if (!preview || preview.kind === "move") return null;
  const sign = preview.delta < 0 ? "−" : "+";
  const offset = `${sign}${formatClipDuration(Math.abs(preview.delta), rate)}`;
  return (
    <div
      className="tooltip trim-tooltip"
      style={{ left: preview.pointer.x + 14, top: preview.pointer.y - 34 }}
    >
      <span>
        {preview.duration !== undefined
          ? formatClipDuration(preview.duration, rate)
          : t(`timeline.gesture.${preview.kind}`)}
      </span>
      <span className="trim-tooltip__offset">{t("timeline.trimOffset", { offset })}</span>
    </div>
  );
}

/**
 * Abspielkopf: feine helle Linie über alle Spuren mit hohlem Kopf im Lineal.
 * Eigene Komponente: Beim Abspielen ändert sich der Kopf 60×/s – nur das hier zeichnet neu.
 */
function PlayheadLine({ toX }: { toX: (flicks: number) => number }) {
  const playhead = useTransport((s) => s.playhead);
  return (
    <div className="playhead" style={{ left: LEFT + toX(playhead) }}>
      <svg className="playhead__head" width="11" height="14" viewBox="0 0 11 14" aria-hidden>
        <path
          d="M1.5 2.5a1.5 1.5 0 0 1 1.5-1.5h5a1.5 1.5 0 0 1 1.5 1.5v6.2a1.5 1.5 0 0 1-.6 1.2L5.5 12.6 2.1 9.9a1.5 1.5 0 0 1-.6-1.2z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
        />
      </svg>
    </div>
  );
}
