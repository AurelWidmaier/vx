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

  close(): void {
    this.closed = true;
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
