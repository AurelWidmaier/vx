import { useMediaDrag } from "../editor/media-drag";
import { useEditor } from "../editor/store";
import { useThumbnailUrl } from "../engine/thumbnails";
import type { MediaAsset } from "@vx/shared-types";

/** Kleine Vorschau, die beim Ziehen eines Mediums am Mauszeiger hängt. */
export function DragGhost() {
  const mediaId = useMediaDrag((s) => s.mediaId);
  const asset = useEditor((s) =>
    mediaId ? (s.project.media[mediaId] as MediaAsset | undefined) : undefined,
  );
  if (!asset) return null;
  return <Ghost asset={asset} />;
}

function Ghost({ asset }: { asset: MediaAsset }) {
  const x = useMediaDrag((s) => s.x);
  const y = useMediaDrag((s) => s.y);
  const thumb = useThumbnailUrl(asset);
  return (
    <div className="drag-ghost" style={{ transform: `translate(${x + 12}px, ${y + 12}px)` }}>
      {thumb && <img src={thumb} alt="" />}
      <span>{asset.name}</span>
    </div>
  );
}
