import { sequenceDuration } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { flicksToFrame, frameToFlicks } from "./time";
import { useTransport } from "./transport";
import { pause } from "../engine/playback";

/** Abspielkopf um `frames` Bilder verschieben (negativ = zurück), bildgenau; pausiert die Wiedergabe. */
export function stepFrames(frames: number): void {
  const rate = selectRootSequence(useEditor.getState()).format.frameRate;
  const { playhead, setPlayhead } = useTransport.getState();
  pause();
  const frame = flicksToFrame(playhead, rate, "floor");
  setPlayhead(frameToFlicks(Math.max(0, frame + frames), rate));
}

/** Um eine Sekunde (in ganzen Bildern der Sequenz) verschieben. */
export function stepSeconds(seconds: number): void {
  const rate = selectRootSequence(useEditor.getState()).format.frameRate;
  stepFrames(seconds * Math.round(rate.num / rate.den));
}

export function goToStart(): void {
  pause();
  useTransport.getState().setPlayhead(0);
}

export function goToEnd(): void {
  pause();
  useTransport.getState().setPlayhead(sequenceDuration(selectRootSequence(useEditor.getState())));
}
