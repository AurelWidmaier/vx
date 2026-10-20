import {
  DataStream,
  Endianness,
  MP4BoxBuffer,
  createFile,
  type ISOFile,
  type Sample,
} from "mp4box";

/**
 * Bildgenauer Zugriff auf eine MP4/MOV-Datei für die Vorschau.
 *
 * 1. Nur der Index (`moov`) wird gelesen; mp4box überspringt die Mediendaten (`mdat`).
 * 2. Für ein Bild werden die nötigen Samples per Range-Request geholt und ab dem letzten
 *    Keyframe (GOP-Anfang) mit WebCodecs decodiert – auf der GPU, wo verfügbar.
 *
 * Zeiten: Eingabe in Sekunden ab dem ersten sichtbaren Bild (Edit-List berücksichtigt).
 */

/** Größe eines Range-Requests beim Suchen des Index. */
const INDEX_CHUNK = 1024 * 1024;
/** Obergrenze für zwischengespeicherte Sample-Daten pro Quelle. */
const BYTE_CACHE_LIMIT = 48 * 1024 * 1024;
/** So viele decodierte Bilder bleiben für schnelles Hin- und Herspringen erhalten. */
const FRAME_CACHE = 6;
/**
 * Wiedergabe: höchstens so viele Bilder im Voraus halten. Hardware-Decoder haben nur wenige
 * Puffer; jedes festgehaltene Bild fehlt dem Decoder – zu viele und er (bzw. `flush`) blockiert.
 */
const PLAY_AHEAD_FRAMES = 1;
/** Wiedergabe: so weit (µs) über das aktuelle Bild hinaus füttern wir den Decoder höchstens. */
const PLAY_AHEAD_US = 500_000;
/** Höchstens so lange (ms) arbeitet ein Wiedergabe-Aufruf am Aufholen, dann kommt das nächste Bild dran. */
const PLAY_CATCHUP_BUDGET_MS = 30;
/** Bilder, die mehr als das (µs) hinter dem Ziel liegen, gelten als veraltet. */
const PLAY_STALE_US = 100_000;
/**
 * Wiedergabe: so viele Samples ab der Decoder-Position sollen schon geladen sein (≈ 2 s bei 60 fps).
 * Ohne Vorausladen wartete der Decoder bei jedem neuen Block auf die Datei – bei 60-fps-Material
 * ruckelte die Wiedergabe dann alle 0,5 s.
 */
const PREFETCH_SAMPLES = 120;
/** Vorausladen in Blöcken dieser Größe (ein Range-Request je Block, höchstens 8 MB). */
const PREFETCH_CHUNK = 30;
/**
 * Rückwärts-Wiedergabe: GOP-Bilder werden verkleinert vorgehalten (längere Kante höchstens so
 * groß). Die Vorschau ist kleiner; so bleiben zwei GOPs auch bei 4K-Material im Rahmen.
 */
const REVERSE_MAX_EDGE = 1280;

/** Fortlaufender Wiedergabe-Decoder (getrennt vom Scrub-Decoder, der mit `flush` arbeitet). */
interface PlayState {
  decoder: VideoDecoder;
  /** Nächstes zu fütterndes Sample (Decodier-Reihenfolge). */
  next: number;
  /** Größter bisher gefütterter Zeitstempel (µs). */
  fedUntil: number;
  /** Decodierte, noch nicht verworfene Bilder, nach Zeitstempel sortiert. */
  frames: VideoFrame[];
  flushed: boolean;
  wake: (() => void) | null;
  /** Aktuelles Ziel (µs): ältere Bilder werden schon bei der Ausgabe verworfen. */
  targetTs: number;
}

export interface VideoSourceInfo {
  codec: string;
  width: number;
  height: number;
  /** Sekunden (sichtbare Dauer). */
  duration: number;
}

async function fetchRange(url: string, start: number, end: number): Promise<ArrayBuffer> {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
  if (res.status !== 206 && res.status !== 200)
    throw new Error(`Lesen fehlgeschlagen (${res.status})`);
  return res.arrayBuffer();
}

/** avcC/hvcC/vpcC/av1C als Decoder-Beschreibung (ohne 8-Byte-Box-Header). */
function decoderDescription(file: ISOFile, trackId: number): Uint8Array | undefined {
  const trak = file.getTrackById(trackId);
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const e = entry as unknown as Record<string, { write(s: DataStream): void } | undefined>;
    const box = e.avcC ?? e.hvcC ?? e.vpcC ?? e.av1C;
    if (box) {
      const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer, 8);
    }
  }
  return undefined;
}

export class VideoSource {
  readonly info: VideoSourceInfo;
  private decoder: VideoDecoder | null = null;
  private readonly bytes = new Map<number, Uint8Array>();
  private bytesSize = 0;
  private readonly frames: VideoFrame[] = [];
  /** Zeitstempel des gesuchten Bilds und das Ergebnis, sobald der Decoder es ausgibt. */
  private wantedTimestamp = -1;
  private result: VideoFrame | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private play: PlayState | null = null;
  /** Ladeaufträge nacheinander (Vorausladen und Bedarf teilen sich die Reihenfolge). */
  private loading: Promise<void> = Promise.resolve();
  /** Bis zu diesem Sample ist Laden schon angefordert (Wiedergabe). */
  private requestedUntil = -1;
  /** Rückwärts-Wiedergabe: decodierte GOPs (Schlüssel = Index des Keyframes). */
  private readonly gops = new Map<number, Promise<VideoFrame[]>>();
  private closed = false;

  private constructor(
    private readonly url: string,
    private readonly samples: Sample[],
    private readonly config: VideoDecoderConfig,
    private readonly timescale: number,
    /** Medienzeit des ersten sichtbaren Bilds (Edit-List), in Timescale-Einheiten. */
    private readonly startOffset: number,
  ) {
    const last = samples.reduce((m, s) => Math.max(m, s.cts + s.duration), 0);
    this.info = {
      codec: config.codec,
      width: config.codedWidth ?? 0,
      height: config.codedHeight ?? 0,
      duration: (last - startOffset) / timescale,
    };
  }

  static async open(url: string): Promise<VideoSource> {
    const file = createFile();
    let ready = false;
    file.onReady = () => {
      ready = true;
    };
    let pos = 0;
    // Box für Box vorwärts; mp4box meldet die nächste benötigte Position (mdat wird übersprungen).
    for (let i = 0; i < 64 && !ready; i++) {
      const data = await fetchRange(url, pos, pos + INDEX_CHUNK - 1);
      if (data.byteLength === 0) break;
      const buf = MP4BoxBuffer.fromArrayBuffer(data, pos);
      const next = file.appendBuffer(buf, data.byteLength < INDEX_CHUNK);
      pos = next > pos ? next : pos + data.byteLength;
    }
    if (!ready) throw new Error("Kein MP4-Index (moov) gefunden");

    const info = file.getInfo();
    const track = info.videoTracks[0];
    if (!track) throw new Error("Keine Videospur");
    const trak = file.getTrackById(track.id);
    const samples = [...trak.samples].sort((a, b) => a.dts - b.dts);
    if (samples.length === 0) throw new Error("Videospur ohne Bilder");

    const config: VideoDecoderConfig = {
      codec: track.codec.startsWith("vp08") ? "vp8" : track.codec,
      codedWidth: track.video?.width ?? track.track_width,
      codedHeight: track.video?.height ?? track.track_height,
      description: decoderDescription(file, track.id),
      hardwareAcceleration: "no-preference",
    };
    const support = await VideoDecoder.isConfigSupported(config);
    if (!support.supported) throw new Error(`Codec ${config.codec} wird nicht unterstützt`);

    // Edit-List: erstes Segment mit media_time ≥ 0 bestimmt den sichtbaren Anfang.
    const elst = (trak as unknown as { edts?: { elst?: { entries: { media_time: number }[] } } })
      .edts?.elst?.entries;
    const startOffset = elst?.find((e) => e.media_time >= 0)?.media_time ?? 0;
    return new VideoSource(url, samples, config, track.timescale, startOffset);
  }

  /**
   * Bild, das zum Zeitpunkt `seconds` sichtbar ist. Der Aufrufer bekommt eine eigene Kopie
   * und muss sie mit `close()` freigeben. Aufrufe werden nacheinander abgearbeitet.
   */
  frameAt(seconds: number): Promise<VideoFrame | null> {
    const run = this.queue.then(() => this.decodeAt(seconds));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Bild für die laufende Wiedergabe: decodiert fortlaufend weiter statt bei jedem Bild ab dem
   * Keyframe. Liefert das neueste fertige Bild ≤ Zeitpunkt (bei Rückstand lieber ein Bild
   * auslassen als die Wiedergabe anzuhalten). Aufrufer gibt die Kopie mit `close()` frei.
   */
  playFrame(seconds: number): Promise<VideoFrame | null> {
    const run = this.queue.then(() => this.decodeForPlayback(seconds));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Bild für die Wiedergabe eines umgekehrten Clips (die Quellzeit läuft rückwärts). Decoder können
   * nur vorwärts: die GOP des Ziels wird einmal ganz decodiert und als eigene, verkleinerte Bilder
   * gehalten (keine Decoder-Puffer); die vorige GOP wird parallel vorbereitet. Aufrufer gibt die
   * Kopie mit `close()` frei.
   */
  reverseFrame(seconds: number): Promise<VideoFrame | null> {
    return this.cachedFrame(seconds, -1);
  }

  /**
   * Bild für die Wiedergabe einer Zeitlupe mit „Mischen“: je Ausgabebild werden zwei
   * Nachbarbilder gebraucht, die der fortlaufende Wiedergabe-Decoder nicht beide halten kann –
   * daher wie beim Umkehren aus dem GOP-Zwischenspeicher (nächste GOP wird vorbereitet).
   */
  blendFrame(seconds: number): Promise<VideoFrame | null> {
    return this.cachedFrame(seconds, 1);
  }

  /** Bild aus dem GOP-Zwischenspeicher; die GOP in Laufrichtung wird schon decodiert. */
  private async cachedFrame(seconds: number, direction: 1 | -1): Promise<VideoFrame | null> {
    if (this.closed) return null;
    const cts = Math.floor(seconds * this.timescale + 1e-6) + this.startOffset;
    const target = this.sampleIndexAt(cts);
    const targetTs = this.toTimestamp(this.samples[target].cts);
    const key = this.gopStart(target);
    const frames = await this.gop(key);
    // Nachbar-GOPs halten (vorwärts: Bild i und i + 1 können in verschiedenen GOPs liegen) und
    // die in Laufrichtung schon decodieren; ältere freigeben.
    const keep = new Set([key]);
    if (key > 0) {
      const previous = this.gopStart(key - 1);
      keep.add(previous);
      if (direction < 0) void this.gop(previous);
    }
    if (direction > 0) {
      let end = key;
      while (end + 1 < this.samples.length && !this.samples[end + 1].is_sync) end++;
      if (end + 1 < this.samples.length) {
        keep.add(end + 1);
        void this.gop(end + 1);
      }
    }
    for (const [k, p] of this.gops) {
      if (keep.has(k)) continue;
      this.gops.delete(k);
      void p.then((list) => list.forEach((f) => f.close()));
    }
    let best: VideoFrame | undefined;
    for (const f of frames) if (f.timestamp <= targetTs) best = f;
    return (best ?? frames[0] ?? null)?.clone() ?? null;
  }

  /** Wiedergabe beendet: Decoder und vorgehaltene Bilder freigeben. */
  stopPlayback(): void {
    for (const p of this.gops.values()) void p.then((list) => list.forEach((f) => f.close()));
    this.gops.clear();
    if (!this.play) return;
    for (const f of this.play.frames) f.close();
    if (this.play.decoder.state !== "closed") this.play.decoder.close();
    this.play = null;
  }

  close(): void {
    this.closed = true;
    this.stopPlayback();
    this.resetDecoder();
    for (const f of this.frames) f.close();
    this.frames.length = 0;
    this.bytes.clear();
  }

  // ---------------------------------------------------------------------------

  /** Index (Decodier-Reihenfolge) des Samples, das bei `cts` sichtbar ist. */
  private sampleIndexAt(cts: number): number {
    let best = 0;
    let bestCts = -Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const c = this.samples[i].cts;
      if (c <= cts && c > bestCts) {
        best = i;
        bestCts = c;
      }
    }
    return best;
  }

  private gopStart(index: number): number {
    let i = index;
    while (i > 0 && !this.samples[i].is_sync) i--;
    return i;
  }

  private gop(key: number): Promise<VideoFrame[]> {
    let p = this.gops.get(key);
    if (!p) {
      p = this.decodeGop(key).catch((e: unknown) => {
        console.error("GOP konnte nicht decodiert werden", e);
        this.gops.delete(key);
        return [];
      });
      this.gops.set(key, p);
    }
    return p;
  }

  /** Eine ganze GOP mit eigenem Decoder decodieren; Bilder verkleinert kopieren, Originale sofort frei. */
  private async decodeGop(key: number): Promise<VideoFrame[]> {
    let end = key;
    while (end + 1 < this.samples.length && !this.samples[end + 1].is_sync) end++;
    await this.loadBytes(key, end);
    const copies: Promise<VideoFrame>[] = [];
    const decoder = new VideoDecoder({
      output: (frame) => {
        const scale = Math.min(
          1,
          REVERSE_MAX_EDGE / Math.max(frame.displayWidth, frame.displayHeight),
        );
        const timestamp = frame.timestamp;
        copies.push(
          createImageBitmap(frame, {
            resizeWidth: Math.max(1, Math.round(frame.displayWidth * scale)),
            resizeHeight: Math.max(1, Math.round(frame.displayHeight * scale)),
            resizeQuality: "medium",
          })
            .then((bitmap) => {
              const copy = new VideoFrame(bitmap, { timestamp });
              bitmap.close();
              return copy;
            })
            .finally(() => frame.close()),
        );
      },
      error: (e) => console.error("Video-Decoder-Fehler (rückwärts)", e),
    });
    decoder.configure(this.config);
    for (let i = key; i <= end; i++) {
      const s = this.samples[i];
      const data = this.bytes.get(i);
      if (!data) throw new Error("Sample-Daten fehlen");
      decoder.decode(
        new EncodedVideoChunk({
          type: s.is_sync ? "key" : "delta",
          timestamp: this.toTimestamp(s.cts),
          duration: Math.round((s.duration / this.timescale) * 1e6),
          data,
        }),
      );
    }
    await decoder.flush();
    decoder.close();
    const frames = await Promise.all(copies);
    return frames.sort((a, b) => a.timestamp - b.timestamp);
  }

  private async decodeAt(seconds: number): Promise<VideoFrame | null> {
    if (this.closed) return null;
    const cts = Math.floor(seconds * this.timescale + 1e-6) + this.startOffset;
    const target = this.sampleIndexAt(cts);
    const targetCts = this.samples[target].cts;
    const timestamp = this.toTimestamp(targetCts);

    const cached = this.frames.find((f) => f.timestamp === timestamp);
    if (cached) return cached.clone();

    let gopStart = target;
    while (gopStart > 0 && !this.samples[gopStart].is_sync) gopStart--;
    // Bei B-Frames kann das Zielbild nach späteren Samples (in Decodier-Reihenfolge) kommen:
    // bis zum nächsten Keyframe nachladen, aber nur so weit, bis das Ziel ausgegeben ist.
    let end = target;
    while (
      end + 1 < this.samples.length &&
      !this.samples[end + 1].is_sync &&
      this.samples[end + 1].cts < targetCts
    ) {
      end++;
    }
    await this.loadBytes(gopStart, end);

    const decoder = this.ensureDecoder();
    this.wantedTimestamp = timestamp;
    this.result?.close();
    this.result = null;
    for (let i = gopStart; i <= end; i++) {
      const s = this.samples[i];
      const data = this.bytes.get(i);
      if (!data) throw new Error("Sample-Daten fehlen");
      decoder.decode(
        new EncodedVideoChunk({
          type: s.is_sync ? "key" : "delta",
          timestamp: this.toTimestamp(s.cts),
          duration: Math.round((s.duration / this.timescale) * 1e6),
          data,
        }),
      );
    }
    // flush liefert alle ausstehenden Bilder; danach braucht der Decoder wieder einen Keyframe.
    await decoder.flush();

    // Der Decoder hat `result` während `flush()` gesetzt (TypeScript sieht das nicht).
    const result = this.takeResult();
    if (!result) return null;
    this.frames.push(result);
    while (this.frames.length > FRAME_CACHE) this.frames.shift()?.close();
    return result.clone();
  }

  private startPlayback(target: number): PlayState {
    this.stopPlayback();
    let gopStart = target;
    while (gopStart > 0 && !this.samples[gopStart].is_sync) gopStart--;
    const state: PlayState = {
      decoder: new VideoDecoder({
        output: (frame) => {
          const frames = state.frames;
          let i = frames.length;
          while (i > 0 && frames[i - 1].timestamp > frame.timestamp) i--;
          frames.splice(i, 0, frame);
          // Überholte Bilder sofort freigeben: nur das neueste Bild ≤ Ziel bleibt (plus Vorlauf).
          while (frames.length > 1 && frames[1].timestamp <= state.targetTs)
            frames.shift()?.close();
          state.wake?.();
        },
        error: (e) => console.error("Video-Decoder-Fehler (Wiedergabe)", e),
      }),
      next: gopStart,
      fedUntil: -Infinity,
      frames: [],
      flushed: false,
      wake: null,
      targetTs: -Infinity,
    };
    state.decoder.configure(this.config);
    this.play = state;
    this.requestedUntil = gopStart - 1;
    return state;
  }

  private async decodeForPlayback(seconds: number): Promise<VideoFrame | null> {
    if (this.closed) return null;
    const cts = Math.floor(seconds * this.timescale + 1e-6) + this.startOffset;
    const target = this.sampleIndexAt(cts);
    const targetTs = this.toTimestamp(this.samples[target].cts);

    let p = this.play;
    const oldest = p?.frames[0]?.timestamp ?? Infinity;
    const jumpedBack = p !== null && targetTs < Math.min(oldest, p.fedUntil);
    // Nach vorn neu beginnen lohnt nur, wenn zwischen Decoder-Position und Ziel ein Keyframe liegt –
    // sonst muss ohnehin ab hier weiterdecodiert werden (nachholen statt endlos neu starten).
    let keyframe = target;
    while (keyframe > 0 && !this.samples[keyframe].is_sync) keyframe--;
    const jumpedAhead = p !== null && keyframe > p.next;
    if (!p || jumpedBack || jumpedAhead) p = this.startPlayback(target);
    const state = p;
    state.targetTs = targetTs;

    const hasTarget = () => state.frames.some((f) => f.timestamp >= targetTs);
    const ahead = () => state.frames.filter((f) => f.timestamp > targetTs).length;

    // Füttern, bis das Zielbild da ist bzw. genug Vorlauf besteht.
    const feed = async (): Promise<boolean> => {
      while (
        state.next < this.samples.length &&
        ahead() < PLAY_AHEAD_FRAMES &&
        (!hasTarget() || state.fedUntil < targetTs + PLAY_AHEAD_US) &&
        state.decoder.decodeQueueSize < 8
      ) {
        this.prefetch(state.next);
        if (!this.bytes.has(state.next)) {
          await this.requestBytes(
            state.next,
            Math.min(state.next + PREFETCH_CHUNK - 1, this.samples.length - 1),
          );
        }
        if (this.play !== state) return false;
        const s = this.samples[state.next];
        const data = this.bytes.get(state.next);
        if (!data) break;
        const ts = this.toTimestamp(s.cts);
        state.decoder.decode(
          new EncodedVideoChunk({
            type: s.is_sync ? "key" : "delta",
            timestamp: ts,
            duration: Math.round((s.duration / this.timescale) * 1e6),
            data,
          }),
        );
        state.fedUntil = Math.max(state.fedUntil, ts);
        state.next++;
      }
      // Dateiende: restliche Bilder aus dem Decoder holen (nicht blockierend).
      if (state.next >= this.samples.length && !state.flushed && !hasTarget()) {
        state.flushed = true;
        state.decoder.flush().catch(() => undefined);
      }
      return true;
    };

    // Aufholen (z. B. nach Start mitten im GOP): in enger Schleife füttern und bei jeder
    // Decoder-Ausgabe weitermachen, bis das Ziel da ist oder das Zeitbudget aufgebraucht ist.
    const deadline = performance.now() + PLAY_CATCHUP_BUDGET_MS;
    if (!(await feed())) return null;
    while (!hasTarget() && performance.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4);
        state.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      state.wake = null;
      if (!(await feed())) return null;
    }

    // Neuestes Bild ≤ Ziel zeigen, ältere freigeben.
    let best = -1;
    for (let i = 0; i < state.frames.length; i++)
      if (state.frames[i].timestamp <= targetTs) best = i;
    for (const f of state.frames.splice(0, Math.max(0, best))) f.close();
    const frame = best >= 0 ? state.frames[0] : undefined;
    // Beim Aufholen kein veraltetes Bild zeigen (sähe aus wie ein Sprung zurück):
    // dann lieber nichts liefern, die Vorschau behält das letzte Bild.
    if (!frame || targetTs - frame.timestamp > PLAY_STALE_US) return null;
    return frame.clone();
  }

  private takeResult(): VideoFrame | null {
    const r = this.result;
    this.result = null;
    return r;
  }

  private toTimestamp(cts: number): number {
    return Math.round(((cts - this.startOffset) / this.timescale) * 1e6);
  }

  private ensureDecoder(): VideoDecoder {
    if (this.decoder && this.decoder.state === "configured") return this.decoder;
    this.decoder = new VideoDecoder({
      // Hardware-Decoder haben nur wenige Bildpuffer: Bilder, die wir nicht brauchen, sofort
      // freigeben – sonst wartet der Decoder auf Puffer und `flush()` endet nie.
      output: (frame) => {
        if (frame.timestamp === this.wantedTimestamp) {
          this.result?.close();
          this.result = frame;
        } else {
          frame.close();
        }
      },
      error: (e) => console.error("Video-Decoder-Fehler", e),
    });
    this.decoder.configure(this.config);
    return this.decoder;
  }

  private resetDecoder(): void {
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = null;
    this.result?.close();
    this.result = null;
  }

  /**
   * Wiedergabe: Daten der nächsten `PREFETCH_SAMPLES` Samples im Hintergrund anfordern, damit der
   * Decoder nie auf die Datei warten muss.
   */
  private prefetch(from: number): void {
    const last = this.samples.length - 1;
    while (this.requestedUntil < Math.min(from + PREFETCH_SAMPLES, last)) {
      const start = Math.max(from, this.requestedUntil + 1);
      const end = Math.min(start + PREFETCH_CHUNK - 1, last);
      this.requestedUntil = end;
      // Fehler zeigt der Bedarfs-Aufruf (er lädt dann selbst noch einmal).
      this.requestBytes(start, end).catch(() => undefined);
    }
  }

  /** Laden einreihen: läuft nach den vorher angeforderten Bereichen (bereits Geladenes entfällt). */
  private requestBytes(from: number, to: number): Promise<void> {
    const job = this.loading.then(() => this.loadBytes(from, to));
    this.loading = job.catch(() => undefined);
    return job;
  }

  /** Lädt fehlende Sample-Daten; aufeinanderfolgende Samples in einem Request (max. 8 MB). */
  private async loadBytes(from: number, to: number): Promise<void> {
    const missing: number[] = [];
    for (let i = from; i <= to; i++) if (!this.bytes.has(i)) missing.push(i);
    let i = 0;
    while (i < missing.length) {
      const first = this.samples[missing[i]];
      let j = i;
      while (
        j + 1 < missing.length &&
        this.samples[missing[j + 1]].offset ===
          this.samples[missing[j]].offset + this.samples[missing[j]].size &&
        this.samples[missing[j + 1]].offset + this.samples[missing[j + 1]].size - first.offset <=
          8 * 1024 * 1024
      ) {
        j++;
      }
      const lastSample = this.samples[missing[j]];
      const buf = new Uint8Array(
        await fetchRange(this.url, first.offset, lastSample.offset + lastSample.size - 1),
      );
      for (let k = i; k <= j; k++) {
        const s = this.samples[missing[k]];
        this.storeBytes(
          missing[k],
          buf.subarray(s.offset - first.offset, s.offset - first.offset + s.size),
        );
      }
      i = j + 1;
    }
  }

  private storeBytes(index: number, data: Uint8Array): void {
    this.bytes.set(index, data);
    this.bytesSize += data.byteLength;
    // Älteste Einträge zuerst verwerfen (Map behält die Einfügereihenfolge).
    for (const [key, value] of this.bytes) {
      if (this.bytesSize <= BYTE_CACHE_LIMIT) break;
      this.bytes.delete(key);
      this.bytesSize -= value.byteLength;
    }
  }
}
