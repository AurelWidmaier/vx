import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { toast } from "../ui/toast-store";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/** Gibt es etwas zu sehen (mindestens ein Clip)? */
export const canExportStill = () =>
  selectRootSequence(useEditor.getState()).tracks.some((t) => t.clips.length > 0);

/**
 * Standbild am Abspielkopf als PNG speichern – gerendert wie der Export (Sequenzgröße, alle
 * Effekte), nicht als Bildschirmfoto der Vorschau.
 */
export async function exportStill(): Promise<void> {
  const { project } = useEditor.getState();
  const t = useTransport.getState().playhead;
  const seconds = (t / 705_600_000).toFixed(2).replace(".", "-");
  const path = await save({
    defaultPath: `${project.name} ${seconds}s.png`,
    filters: [{ name: "PNG", extensions: ["png"] }],
  });
  if (!path) return;
  const target = path.toLowerCase().endsWith(".png") ? path : `${path}.png`;
  try {
    await mediaIpc.exportStill(JSON.stringify(project), t, target);
    toast({
      kind: "success",
      title: i18n.t("still.saved"),
      action: { label: i18n.t("still.reveal"), run: () => void revealItemInDir(target) },
    });
  } catch (e) {
    toast({ kind: "error", title: i18n.t("still.failed"), message: String(e) });
  }
}
