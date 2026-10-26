import type {
  MediaAsset,
  MotionSpec,
  ProjectFile,
  RenderGraph,
  StickerSpec,
  TextSpec,
} from "@vx/shared-types";
import { mediaUrl } from "../ipc/media";
import { forceProxy, hasAlpha, needsProxy, proxyPath } from "./proxies";
import { Compositor, type LayerFrame, type ProbeRequest, type ProbeResult } from "./compositor";
import { coreIfLoaded, loadCore } from "./core";
import { ensureFontVariant, useFonts } from "./fonts";
import { ensureSticker, useStickers } from "./stickers";
import { useScopes } from "./scope-settings";
import { onScopesInvalidated, scopesDue } from "./scopes";
import type { RasterImage } from "./compositor";
import type { Timeline } from "./core-wasm/vx_core_wasm";
import { VideoSource } from "./video-source";

const FLICKS_PER_SECOND = 705_600_000;
/** Wiedergabe: so weit voraus werden kommende Clips geöffnet und vordecodiert. */
const PREWARM_FLICKS = FLICKS_PER_SECOND;

/** Bild einer Quelle: decodiertes Video (GPU) oder Rasterbild (Standbild mit Alpha). */
type SourceFrame = VideoFrame | RasterImage;

/** Liefert Bilder einer Mediendatei (Video oder Standbild). */
interface FrameSource {
  frameAt(seconds: number): Promise<SourceFrame | null>;
  /** Fortlaufend für die Wiedergabe (Standbilder: wie `frameAt`). */
  playFrame(seconds: number): Promise<SourceFrame | null>;
  /** Wiedergabe rückwärts (umgekehrte Clips; Standbilder: wie `frameAt`). */
  reverseFrame(seconds: number): Promise<SourceFrame | null>;
  /** Zeitlupe mit Mischen: Nachbarbilder (Standbilder: wie `frameAt`). */
  blendFrame(seconds: number): Promise<VideoFrame | null>;
  stopPlayback(): void;
  close(): void;
}

/**
 * Bilddatei → Bild für den Compositor (auch vom Golden-Test benutzt: gleicher Weg wie die App).
 * Mit Alpha als Rasterbild (gerade RGBA-Bytes, wie der Export-Decoder): Der Weg über
 * `importExternalTexture` verändert halbtransparente Bildpunkte (gemessen bis 41 Stufen).
 * Deckende Bilder bleiben VideoFrame (liegt auf der GPU, kein Hochladen je Bild).
 */
export async function decodeStill(blob: Blob, alpha: boolean): Promise<VideoFrame | RasterImage> {
  // Gerades Alpha und Originalfarben (wie der Export-Decoder); Standard wäre vormultipliziert.
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const frame = new VideoFrame(bitmap, { timestamp: 0 });
  bitmap.close();
  if (!alpha) return frame;
  try {
    const { displayWidth: w, displayHeight: h } = frame;
    const rgba = new Uint8Array(w * h * 4);
    await frame.copyTo(rgba, { format: "RGBA", rect: { x: 0, y: 0, width: w, height: h } });
    return { displayWidth: w, displayHeight: h, rgba, close() {} };
  } finally {
    frame.close();
  }
}

/** Standbild: einmal laden und bereitstellen (gleicher Weg in den Compositor wie im Golden-Test). */
class ImageSource implements FrameSource {
  private constructor(private readonly frame: SourceFrame) {}

  static async open(url: string, alpha: boolean): Promise<ImageSource> {
    const parts: ArrayBuffer[] = [];
    // Das Protokoll liefert höchstens 8 MB pro Antwort → in Stücken lesen.
    for (let pos = 0; ;) {
      const res = await fetch(url, { headers: { Range: `bytes=${pos}-` } });
      if (res.status !== 206) throw new Error(`Bild nicht lesbar (${res.status})`);
      const buf = await res.arrayBuffer();
      parts.push(buf);
      const total = Number(res.headers.get("content-range")?.split("/")[1] ?? 0);
      pos += buf.byteLength;
      if (buf.byteLength === 0 || pos >= total) break;
    }
    return new ImageSource(await decodeStill(new Blob(parts), alpha));
  }

  frameAt(): Promise<SourceFrame> {
    // Rasterbilder sind unveränderlich und brauchen kein Schließen – dasselbe Objekt genügt.
    return Promise.resolve(this.frame instanceof VideoFrame ? this.frame.clone() : this.frame);
  }

  playFrame(): Promise<SourceFrame> {
    return this.frameAt();
  }
  reverseFrame(): Promise<SourceFrame> {
    return this.playFrame();
  }
  blendFrame(): Promise<VideoFrame | null> {
    return Promise.resolve(null); // Standbilder werden nie gemischt
  }

  stopPlayback(): void {
    // nichts vorzuhalten
  }

  close(): void {
    this.frame.close();
  }
}

export type SourceStatus =
  | { state: "loading" }
  | { state: "proxy" }
  | { state: "ready" }
  | { state: "error"; message: string };

/**
 * Vorschau: Projekt + Zeitpunkt → Bild auf dem Canvas.
 * `resolve()` (vx-core, WASM) entscheidet, was zu sehen ist; Quellen liefern die Bilder,
 * der Compositor setzt sie zusammen. Schnelle Folgeanfragen werden zusammengefasst
 * (nur das zuletzt gewünschte Bild wird gerendert).
 */
export class PreviewEngine {
  private timeline: Timeline | null = null;
  private project: ProjectFile | null = null;
  private readonly sources = new Map<string, Promise<FrameSource>>();
  /** Medien, deren Vorschau aus einem Proxy kommt (Rotation ist dort schon eingerechnet). */
  private readonly proxied = new Set<string>();
  private wanted: number | null = null;
  /** Zuletzt angeforderte Zeit (`show`). */
  private requested: number | null = null;
  private playing = false;
  /** Bereits vorgewärmte Clips (pro Wiedergabe), damit nicht jedes Bild erneut vorgewärmt wird. */
  private readonly prewarmed = new Set<string>();
  private rendering = false;
  onStatus: (mediaId: string, status: SourceStatus) => void = () => undefined;
  /** Diagnose (Dev-Werkzeuge, Tests): Anzahl gezeichneter Bilder und zuletzt gezeigte Clips. */
  readonly stats = { renders: 0, lastTime: -1, lastClips: [] as string[] };

  private constructor(private readonly compositor: Compositor) {}

  private reversedClips = new Set<string>();

  static async create(canvas: HTMLCanvasElement): Promise<PreviewEngine> {
    const core = await loadCore();
    const compositor = await Compositor.create(canvas, core);
    const engine = new PreviewEngine(compositor);
    engine.timeline = new core.Timeline();
    // Neue Schrift registriert: alte Raster (mit Ersatzschrift) verwerfen, Bild neu zeichnen.
    const stopFonts = useFonts.subscribe((s, prev) => {
      if (s.loaded === prev.loaded) return;
      textImages.clear();
      if (engine.stats.lastTime >= 0) engine.show(engine.stats.lastTime);
    });
    // Sticker geladen: Bild neu zeichnen (fehlende Sticker wurden ausgelassen).
    const stopStickers = useStickers.subscribe((s, prev) => {
      if (s.loaded !== prev.loaded && engine.stats.lastTime >= 0) {
        engine.show(engine.stats.lastTime);
      }
    });
    // Scopes sichtbar geworden, Einstellung geändert oder Messung erbeten: aktuelles Bild neu.
    const stopScopes = onScopesInvalidated(() => {
      const t = engine.requested ?? engine.stats.lastTime;
      if (t >= 0 && !engine.playing) engine.show(t);
    });
    engine.stopFonts = () => {
      stopFonts();
      stopStickers();
      stopScopes();
    };
    return engine;
  }

  setProject(project: ProjectFile): void {
    this.project = project;
    // Umgekehrte Clips laufen bei der Wiedergabe über den GOP-Puffer der Quelle.
    this.reversedClips = new Set(
      Object.values(project.sequences).flatMap((s) =>
        s.tracks.flatMap((t) =>
          t.clips.filter((c) => c.type === "media" && c.reversed === true).map((c) => c.id),
        ),
      ),
    );
    this.timeline?.setProject(JSON.stringify(project));
    // Quellen von Medien, die nicht mehr im Projekt sind, schließen.
    for (const [id, source] of this.sources) {
      if (!(id.split("#")[0] in project.media)) {
        this.sources.delete(id);
        void source.then(
          (s) => s.close(),
          () => undefined,
        );
      }
    }
  }

  /** Wiedergabe an/aus: im Wiedergabe-Modus wird fortlaufend decodiert statt gesucht. */
  setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;
    this.prewarmed.clear();
    if (!playing) {
      for (const s of this.sources.values())
        void s.then(
          (x) => x.stopPlayback(),
          () => undefined,
        );
    }
  }

  /**
   * Misst ein Zwischenbild einer Ebene (Pipetten, Auto): zeichnet das aktuelle Bild neu und nimmt die
   * Ebene vor der gewünschten Effekt-Instanz auf. `null`, wenn sie nicht im Bild ist.
   */
  probe(req: ProbeRequest): Promise<ProbeResult | null> {
    const result = this.compositor.probe(req);
    // Zuletzt gewünschte Zeit (nicht die zuletzt gezeichnete): sonst überschriebe die Messung einen
    // gerade angeforderten neuen Abspielkopf mit dem alten Bild.
    if (this.requested !== null) this.show(this.requested);
    return result;
  }

  /** Fordert das Bild zum Zeitpunkt `t` (Flicks) an. */
  show(t: number): void {
    this.requested = t;
    this.wanted = t;
    if (!this.rendering) void this.loop();
  }

  private stopFonts: () => void = () => undefined;

  /**
   * Erfüllt sich, wenn die GPU der Vorschau verloren geht (nicht beim eigenen `destroy()`).
   * Danach zeichnet die Engine nichts mehr – der Player legt eine neue an.
   */
  get gpuLost(): Promise<string> {
    return this.compositor.lost.then((info) =>
      info.reason === "destroyed" ? new Promise<string>(() => undefined) : info.message,
    );
  }

  destroy(): void {
    this.stopFonts();
    for (const s of this.sources.values())
      void s.then(
        (x) => x.close(),
        () => undefined,
      );
    this.sources.clear();
    this.compositor.destroy();
    this.timeline?.free();
  }

  // ---------------------------------------------------------------------------

  private async loop(): Promise<void> {
    this.rendering = true;
    try {
      while (this.wanted !== null) {
        const t = this.wanted;
        this.wanted = null;
        await this.renderAt(t);
      }
    } finally {
      this.rendering = false;
    }
  }

  private async renderAt(t: number): Promise<void> {
    const project = this.project;
    if (!project || !this.timeline) return;
    const json = this.timeline.resolve(project.rootSequenceId, t);
    if (!json) return;
    const graph = JSON.parse(json) as RenderGraph;

    const layers: LayerFrame[] = [];
    try {
      const frames = await Promise.all(
        graph.layers.map(async (layer, index) => {
          // Text: gerastert von vx-text (WASM, gleicher Code wie der Export), wie ein Bild.
          if (layer.text) {
            // Schnitt bei Bedarf laden; fertig → `useFonts.loaded` → neu zeichnen (siehe create).
            void ensureFontVariant(layer.text.font, layer.text.weight, layer.text.italic);
            const frame = textFrame(layer.text);
            return frame ? { layer, preRotated: true, frame } : null;
          }
          // Motion Graphic: Skript (vx-motion, WASM wie der Export) zeichnet die Ebene.
          if (layer.motion) {
            for (const font of motionFonts(layer.motion.script)) {
              void ensureFontVariant(font, 400, false);
              void ensureFontVariant(font, 700, false);
            }
            const frame = motionFrame(
              layer.motion,
              graph.width,
              graph.height,
              this.playing ? 0.5 : 1,
            );
            return frame ? { layer, preRotated: true, frame } : null;
          }
          // Sticker: SVG, gerastert von vx-text (resvg) wie im Export.
          if (layer.sticker) {
            void ensureSticker(layer.sticker.id);
            const frame = stickerFrame(layer.sticker);
            return frame ? { layer, preRotated: true, frame } : null;
          }
          const asset = project.media[layer.mediaId] as MediaAsset | undefined;
          if (!asset) return null;
          // Dieselbe Datei zweimal im Bild (Übergang zwischen zwei Stücken eines Videos): eigene
          // Quelle je Vorkommen – ein Wiedergabe-Decoder kann nur an einer Stelle laufen.
          const slot = graph.layers
            .slice(0, index)
            .filter((l) => l.mediaId === layer.mediaId).length;
          try {
            const source = await this.source(asset, slot);
            const seconds = layer.sourceTime / FLICKS_PER_SECOND;
            // Mischen (Zeitlupe): zwei Nachbarbilder; beim Abspielen aus dem GOP-Speicher.
            const blend = layer.blend;
            const frame = await (!this.playing
              ? source.frameAt(seconds)
              : this.reversedClips.has(layer.clipId)
                ? source.reverseFrame(seconds)
                : blend
                  ? source.blendFrame(seconds)
                  : source.playFrame(seconds));
            if (!frame) return null;
            const nextFrame = blend
              ? await (this.playing ? source.blendFrame : source.frameAt).call(
                  source,
                  blend.nextTime / FLICKS_PER_SECOND,
                )
              : null;
            // Mischen gibt es nur bei Videos (Bilder liefern dort nichts).
            const next = nextFrame instanceof VideoFrame ? nextFrame : null;
            return {
              layer,
              preRotated: this.proxied.has(asset.id),
              // Proxy eines Videos mit Alphakanal: Farbe oben, Alpha unten.
              alphaStacked: this.proxied.has(asset.id) && hasAlpha(asset),
              frame,
              ...(next ? { next } : {}),
            };
          } catch {
            return null; // Fehler ist bereits über onStatus gemeldet
          }
        }),
      );
      for (const f of frames) if (f) layers.push(f);
      // Wiedergabe: fehlt ein Bild noch (Decoder holt auf), das vorige Bild stehen lassen statt
      // kurz eine Ebene wegzulassen – das würde flackern.
      const missing = graph.layers.length - layers.length;
      if (this.playing && missing > 0) return;
      if (this.playing) this.prewarm(project, t, graph);
      // Während des Decodierens kam schon ein neuerer Wunsch: bei der Wiedergabe dieses Bild
      // verwerfen (das nächste folgt sofort). Beim Scrubben/Skimmen trotzdem zeigen – sonst bliebe
      // der Player leer, solange die Maus sich bewegt (jeder Sprung dauert länger als ein Bild).
      if (this.playing && this.wanted !== null) return;
      // Scopes: „nachher“ zählt das gezeigte Bild, „vorher“ ein zweites ohne Farbkorrektur. Der
      // Sampler liest dasselbe Bild wie die Scopes (sonst beim Pausieren das gezeigte).
      const scopes = scopesDue(this.playing, t);
      const point = useScopes.getState().sample;
      const sample = point && (scopes || !this.playing) ? { u: point.u, v: point.v } : undefined;
      const before = scopes?.source === "before";
      this.compositor.render(
        graph.width,
        graph.height,
        graph.background,
        layers,
        graph.adjustments,
        graph.transitions,
        { scopes: before ? undefined : (scopes ?? undefined), sample: before ? undefined : sample },
      );
      if (before) {
        this.compositor.render(
          graph.width,
          graph.height,
          graph.background,
          layers,
          graph.adjustments,
          graph.transitions,
          { scopes, bypassColor: true, scopesOnly: true, sample },
        );
      }
      this.stats.renders++;
      this.stats.lastTime = t;
      this.stats.lastClips = layers.map((l) => l.layer.clipId);
    } finally {
      for (const { frame, next } of layers) {
        frame.close();
        next?.close();
      }
    }
  }

  /**
   * Öffnet die Quellen der Clips, die in der nächsten Sekunde beginnen, und decodiert ihr erstes
   * Bild vor – sonst stockt die Wiedergabe am Clip-Übergang (Index laden, Decoder anlaufen).
   * Medien, die gerade selbst laufen, werden nicht angefasst (ein Wiedergabe-Decoder pro Quelle).
   */
  private prewarm(project: ProjectFile, t: number, current: RenderGraph): void {
    if (!this.timeline) return;
    const json = this.timeline.resolve(project.rootSequenceId, t + PREWARM_FLICKS);
    if (!json) return;
    const upcoming = JSON.parse(json) as RenderGraph;
    // Quelle = Datei + Vorkommen im Bild (wie in `renderAt`): die zweite Quelle derselben Datei für
    // einen Übergang wird so schon vor dem Fenster geöffnet.
    const keyOf = (g: RenderGraph, i: number) =>
      `${g.layers[i].mediaId}#${g.layers.slice(0, i).filter((l) => l.mediaId === g.layers[i].mediaId).length}`;
    const busy = new Set(current.layers.map((_, i) => keyOf(current, i)));
    for (const [index, layer] of upcoming.layers.entries()) {
      const slot = upcoming.layers
        .slice(0, index)
        .filter((l) => l.mediaId === layer.mediaId).length;
      if (this.prewarmed.has(`${layer.clipId}#${slot}`) || busy.has(keyOf(upcoming, index)))
        continue;
      if (current.layers.some((l) => l.clipId === layer.clipId)) continue;
      const asset = project.media[layer.mediaId] as MediaAsset | undefined;
      if (!asset) continue;
      this.prewarmed.add(`${layer.clipId}#${slot}`);
      // Erstes Bild des kommenden Clips: Startpunkt = Quellzeit eine Sekunde später minus Vorlauf.
      const clip = project.sequences[project.rootSequenceId].tracks
        .flatMap((tr) => tr.clips)
        .find((c) => c.id === layer.clipId);
      const startSource = clip && clip.type === "media" ? clip.sourceIn : layer.sourceTime;
      // Übergang: Vorlauf beginnt vor dem Clip – das Bild zur dann gültigen Quellzeit vorwärmen.
      const at = slot > 0 ? layer.sourceTime : startSource;
      void this.source(asset, slot)
        .then((s) => s.playFrame(at / FLICKS_PER_SECOND))
        .then((f) => f?.close())
        .catch(() => undefined);
    }
  }

  private source(asset: MediaAsset, slot = 0): Promise<FrameSource> {
    const key = slot === 0 ? asset.id : `${asset.id}#${slot}`;
    let source = this.sources.get(key);
    if (!source) {
      source = this.openSource(asset).then(
        (s) => {
          this.onStatus(asset.id, { state: "ready" });
          return s;
        },
        (err: unknown) => {
          this.onStatus(asset.id, { state: "error", message: String(err) });
          this.sources.delete(key); // später erneut versuchen
          throw err;
        },
      );
      this.sources.set(key, source);
    }
    return source;
  }

  private async openSource(asset: MediaAsset): Promise<FrameSource> {
    if (asset.kind === "image") {
      this.onStatus(asset.id, { state: "loading" });
      return ImageSource.open(mediaUrl(asset.path), asset.info.video?.alpha === true);
    }
    if (!needsProxy(asset)) {
      this.onStatus(asset.id, { state: "loading" });
      try {
        return await VideoSource.open(mediaUrl(asset.path));
      } catch (err) {
        // Original lässt sich in der Vorschau nicht öffnen → automatisch auf einen Proxy wechseln.
        console.warn(`${asset.name}: Vorschau aus dem Original nicht möglich, erstelle Proxy`, err);
        forceProxy(asset);
      }
    }
    this.onStatus(asset.id, { state: "proxy" });
    const path = await proxyPath(asset);
    this.proxied.add(asset.id);
    return VideoSource.open(mediaUrl(path));
  }
}

/** Gerasterte Texte (je Einstellung einmal; animierter Text rastert je Bild neu). */
const textImages = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
const MAX_TEXT_IMAGES = 64;

/** Text als Rasterbild aus vx-text (WASM, wie der Export); `null`, solange der Kern lädt. */
function textFrame(spec: TextSpec): RasterImage | null {
  const core = coreIfLoaded();
  if (!core) return null;
  const key = JSON.stringify(spec);
  let img = textImages.get(key);
  if (!img) {
    if (textImages.size > MAX_TEXT_IMAGES) textImages.clear();
    const raster = core.textRasterize(key);
    img = { width: raster.width, height: raster.height, rgba: raster.rgba };
    raster.free();
    textImages.set(key, img);
  }
  return { displayWidth: img.width, displayHeight: img.height, rgba: img.rgba, close() {} };
}

/** Sticker als Rasterbild (Cache wie Text); `null`, solange Kern oder SVG fehlen. */
function stickerFrame(spec: StickerSpec): RasterImage | null {
  const core = coreIfLoaded();
  if (!core) return null;
  const key = `s:${spec.id}:${spec.size}`;
  let img = textImages.get(key);
  if (!img) {
    const raster = core.stickerRasterize(spec.id, spec.size);
    if (!raster) return null;
    if (textImages.size > MAX_TEXT_IMAGES) textImages.clear();
    img = { width: raster.width, height: raster.height, rgba: raster.rgba };
    raster.free();
    textImages.set(key, img);
  }
  return { displayWidth: img.width, displayHeight: img.height, rgba: img.rgba, close() {} };
}

/** Gerenderte Motion-Ebenen (je Zeit, Werten und Maßstab; animiert = je Bild neu). */
const motionImages = new Map<string, RasterImage>();
const MAX_MOTION_IMAGES = 48;
/** Letzter Skriptfehler je Skript (Anzeige im Inspector). */
export const motionErrors = new Map<string, string>();

function motionFonts(script: string): string[] {
  return coreIfLoaded()?.motionFonts(script) ?? [];
}

/**
 * Motion-Ebene als Rasterbild: nur der bedeckte Ausschnitt (`region`, Anteile der Fläche), damit
 * wenig hochgeladen wird; beim Abspielen in halber Auflösung. `null` bei Skriptfehler.
 */
function motionFrame(
  spec: MotionSpec,
  width: number,
  height: number,
  scale: number,
): RasterImage | null {
  const core = coreIfLoaded();
  if (!core) return null;
  const key = `${scale}:${width}x${height}:${JSON.stringify(spec)}`;
  const cached = motionImages.get(key);
  if (cached) return cached;
  try {
    const r = core.motionRender(JSON.stringify(spec), width, height, scale);
    const [cw, ch] = [r.canvasWidth, r.canvasHeight];
    const backdrop = r.backdrop;
    const frame: RasterImage = {
      displayWidth: r.width,
      displayHeight: r.height,
      rgba: r.rgba,
      region: [r.x / cw, r.y / ch, (r.x + r.width) / cw, (r.y + r.height) / ch],
      ...(backdrop.length > 0 ? { backdrop: { rgba: backdrop, radius: r.backdropRadius } } : {}),
      close() {},
    };
    r.free();
    motionErrors.delete(spec.script);
    if (motionImages.size > MAX_MOTION_IMAGES) motionImages.clear();
    motionImages.set(key, frame);
    return frame;
  } catch (err) {
    motionErrors.set(spec.script, String(err));
    return null;
  }
}

/** Größe des gerasterten Stickers (Rahmen im Player); `null`, solange er fehlt. */
export function stickerSize(spec: StickerSpec): { width: number; height: number } | null {
  const img = stickerFrame(spec);
  return img ? { width: img.displayWidth, height: img.displayHeight } : null;
}

/** Größe des gerasterten Texts in Sequenz-Pixeln (Rahmen im Player); `null`, solange der Kern lädt. */
export function textSize(spec: TextSpec): { width: number; height: number } | null {
  const img = textFrame(spec);
  return img ? { width: img.displayWidth, height: img.displayHeight } : null;
}

/** Nach dem Laden einer Schrift: gerasterte Texte verwerfen (sie könnten die Ersatzschrift zeigen). */
export function clearTextImages(): void {
  textImages.clear();
}
