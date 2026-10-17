import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import type { JobEvent } from "../ipc/media";
import { exportProgress } from "../editor/export";
import { proxyProgress } from "./proxies";

/** Aktive Hintergrundjobs (wartend oder laufend), gespeist aus den `job-update`-Events. */
interface JobsState {
  active: Record<number, JobEvent>;
}

export const useJobs = create<JobsState>()(() => ({ active: {} }));

function apply(ev: JobEvent) {
  if (ev.kind === "proxy" && ev.progress !== null) proxyProgress(ev.tag, ev.progress);
  if (ev.kind === "export" && ev.progress !== null) exportProgress(ev.progress);
  useJobs.setState((s) => {
    const others = Object.values(s.active).filter((j) => j.id !== ev.id);
    const stillActive = ev.state === "queued" || ev.state === "running";
    const list = stillActive ? [...others, ev] : others;
    return { active: Object.fromEntries(list.map((j) => [j.id, j])) };
  });
}

/** Einmal in der App einhängen. */
export function useJobEvents(): void {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const unlisten = listen<JobEvent>("job-update", (e) => apply(e.payload));
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
}
