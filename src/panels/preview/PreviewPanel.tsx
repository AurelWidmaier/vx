import { LoaderCircle, Pause, Play, Scan } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CommandButton } from "../../app/commands/CommandButton";
import { commandEntry } from "../../app/commands/menu";
import { useUi } from "../../app/ui-store";
import { openMenuAt } from "../../ui/menu-store";
import { PipetteOverlay } from "./PipetteOverlay";
import { SamplerOverlay } from "./SamplerOverlay";
import { TransformOverlay } from "./TransformOverlay";
import { sequenceDuration } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { usePlayerPreview, useTransport } from "../../editor/transport";
import { togglePlayback, usePlayback } from "../../engine/playback";
import { useLuts } from "../../engine/luts";
import { useProxies } from "../../engine/proxies";
import { cacheKey } from "../../engine/thumbnails";
import { setActivePreview } from "../../engine/preview-probe";
import { PreviewEngine, type SourceStatus } from "../../engine/preview-engine";
import { useCore } from "../../engine/useCore";
import { formatAspect } from "../../ui/format";
import { IconButton } from "../../ui/IconButton";

const PENDING_TIMECODE = "--:--:--:--";

export function PreviewPanel() {
  const { t } = useTranslation();
  const core = useCore();
  const sequence = useEditor(selectRootSequence);
  const media = useEditor((s) => s.project.media);
  const { width, height, frameRate } = sequence.format;
  const playhead = useTransport((s) => s.playhead);
  const duration = sequenceDuration(sequence);
  const playing = usePlayback((s) => s.playing);
  const preparing = usePlayback((s) => s.preparing);
  const zoom = useUi((s) => s.playerZoom);
  const fullscreen = useUi((s) => s.playerFullscreen);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<PreviewEngine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  // Zählt Neustarts der Vorschau nach GPU-Verlust (z. B. Treiber-Neustart): neuer Wert = neue Engine.
  const [gpuEpoch, setGpuEpoch] = useState(0);
  // Eine LUT ist fertig geladen → aktuelles Bild neu zeichnen (vorher blieb der Effekt aus).
  useEffect(
    () => useLuts.subscribe(() => engineRef.current?.show(useTransport.getState().playhead)),
    [],
  );
  const [statuses, setStatuses] = useState<Record<string, SourceStatus>>({});

  // Engine-Lebenszyklus: Projekt- und Abspielkopf-Änderungen direkt abonnieren (ohne React-Render).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !("gpu" in navigator)) {
      setEngineError(t("preview.noWebGpu"));
      return;
    }
    let engine: PreviewEngine | null = null;
    let disposed = false;
    const unsubscribers: (() => void)[] = [];

    void PreviewEngine.create(canvas).then(
      (e) => {
        if (disposed) {
          e.destroy();
          return;
        }
        engine = e;
        engineRef.current = e;
        setActivePreview(e);
        if (import.meta.env.DEV) Object.assign(window, { __vxPreview: e });
        e.onStatus = (id, status) => setStatuses((s) => ({ ...s, [id]: status }));
        void e.gpuLost.then((message) => {
          if (disposed) return;
          console.warn("Vorschau: GPU verloren, neu starten –", message);
          setGpuEpoch((n) => n + 1);
        });
        e.setProject(useEditor.getState().project);
        e.show(useTransport.getState().playhead);
        unsubscribers.push(
          useEditor.subscribe((state, prev) => {
            if (state.project === prev.project || usePlayerPreview.getState().frame) return;
            e.setProject(state.project);
            e.show(useTransport.getState().playhead);
          }),
          useTransport.subscribe((state, prev) => {
            if (state.playhead !== prev.playhead && !usePlayerPreview.getState().frame) {
              e.show(state.playhead);
            }
          }),
          // Vorübergehendes Bild (Trim-Kante): eigener Projektstand; danach zurück zum Modell.
          usePlayerPreview.subscribe(({ frame }, prev) => {
            if (frame) {
              if (frame.project !== prev.frame?.project) e.setProject(frame.project);
              e.show(frame.time);
            } else if (prev.frame) {
              e.setProject(useEditor.getState().project);
              e.show(useTransport.getState().playhead);
            }
          }),
          usePlayback.subscribe((state) => e.setPlaying(state.playing)),
        );
      },
      (err: unknown) => setEngineError(String(err)),
    );
    return () => {
      disposed = true;
      for (const u of unsubscribers) u();
      if (engine) setActivePreview(null);
      engine?.destroy();
      engineRef.current = null;
    };
  }, [t, gpuEpoch]);

  // Canvas-Auflösung = angezeigte Größe × Pixeldichte, höchstens die Sequenzauflösung.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      const scale = Math.min(1, (entry.contentRect.width * devicePixelRatio) / width);
      canvas.width = Math.max(2, Math.round(width * scale));
      canvas.height = Math.max(2, Math.round(height * scale));
      // Nach Größenänderung ist der Canvas-Inhalt leer → aktuelles Bild neu anfordern.
      engineRef.current?.show(useTransport.getState().playhead);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [width, height]);

  // Timecodes kommen aus vx-core (WASM), damit sie bildgenau zum Export passen.
  const timecode = (flicks: number) => {
    if (!core) return PENDING_TIMECODE;
    try {
      // Drop-Frame bei 29,97/59,94 (Standard in Profi-Programmen); andere Raten ignorieren das Flag.
      return core.timecodeAt(Math.round(flicks), frameRate.num, frameRate.den, true);
    } catch {
      return PENDING_TIMECODE; // nie wegen einer Anzeige das Panel abstürzen lassen
    }
  };

  const proxies = useProxies((s) => s.byKey);
  const proxyWaits = Object.entries(statuses)
    .filter(([id, s]) => s.state === "proxy" && id in media)
    .map(([id]) => {
      const entry = proxies[cacheKey(media[id].fingerprint)] as
        (typeof proxies)[string] | undefined;
      const pct = entry?.state === "pending" ? Math.round(entry.progress * 100) : 0;
      return { id, name: media[id].name, pct };
    });
  const failures = Object.entries(statuses).filter(
    (e): e is [string, { state: "error"; message: string }] =>
      e[1].state === "error" && e[0] in media,
  );

  return (
    <div className={["preview", fullscreen ? "preview--fullscreen" : ""].join(" ").trim()}>
      {/* Titelband 41 px wie Inspector und Medien (Vorlage 174745.png) */}
      <header className="panel-bar">
        <span className="panel-bar__title">{t("preview.title", { name: sequence.name })}</span>
      </header>
      <div className={["preview__stage", zoom !== 1 ? "is-zoomed" : ""].join(" ").trim()}>
        {/* Rahmen und Hilfslinien liegen genau über dem Bild (gleiche Größe wie der Canvas). */}
        <div
          className={["preview__frame", zoom !== 1 ? "is-zoomed" : ""].join(" ").trim()}
          style={{ "--player-zoom": zoom, "--player-ar": height / width } as React.CSSProperties}
        >
          <canvas
            ref={canvasRef}
            className="preview__canvas"
            style={{ aspectRatio: `${width} / ${height}` }}
          />
          <TransformOverlay seqWidth={width} seqHeight={height} />
          <PipetteOverlay canvas={canvasRef} />
          <SamplerOverlay canvas={canvasRef} />
        </div>
        {proxyWaits.length > 0 && (
          <div className="preview__notice preview__notice--info">
            {proxyWaits.map((w) => (
              <div key={w.id}>{t("preview.proxyPending", { name: w.name, pct: w.pct })}</div>
            ))}
          </div>
        )}
        {(engineError || failures.length > 0) && (
          <div className="preview__notice">
            {engineError ??
              failures.map(([id, s]) => (
                <div key={id}>
                  {t("preview.sourceFailed", { name: media[id].name })}
                  <span className="preview__notice-detail">{s.message}</span>
                </div>
              ))}
          </div>
        )}
      </div>
      <footer className="preview__controls">
        <span className="timecode">
          <span className="timecode__current">{timecode(playhead)}</span>
          <span className="timecode__divider" aria-hidden />
          <span className="timecode__total">{timecode(duration)}</span>
        </span>
        <IconButton
          icon={preparing ? LoaderCircle : playing ? Pause : Play}
          label={t(playing ? "preview.pause" : "preview.play")}
          disabled={duration === 0}
          onClick={togglePlayback}
          className={["preview__play", preparing ? "spin" : ""].join(" ")}
        />
        <span className="preview__right">
          {/* Vorschauqualität (Halb/Viertel) folgt mit der Effekt-Laufzeit (M6). */}
          <span
            className="preview__tag is-disabled"
            title={`${t("preview.qualityHint")} – ${t("inspector.comingWith", { milestone: "M6" })}`}
          >
            {t("preview.quality")}
          </span>
          <button
            type="button"
            className="preview__tag preview__zoom"
            aria-haspopup="menu"
            title={t("preview.zoomMenu")}
            onClick={(e) =>
              openMenuAt(e.currentTarget, [
                commandEntry("player.fit", t),
                commandEntry("player.zoomIn", t),
                commandEntry("player.zoomOut", t),
              ])
            }
          >
            <Scan size={12} strokeWidth={1.75} aria-hidden />
            {zoom === 1 ? t("preview.fit") : `${Math.round(zoom * 100)} %`}
          </button>
          <span className="preview__tag" title={t("preview.aspect")}>
            {formatAspect(width, height)}
          </span>
          <CommandButton id="player.fullscreen" size="sm" />
        </span>
      </footer>
    </div>
  );
}
