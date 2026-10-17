// Meldet alle eingebauten Panels an. Neue Panels: Ordner anlegen und hier registrieren.
import { registerPanel } from "../app/panel-registry";
import { InspectorPanel } from "./inspector/InspectorPanel";
import { MediaPoolPanel } from "./media-pool/MediaPoolPanel";
import { PreviewPanel } from "./preview/PreviewPanel";
import { TimelinePanel } from "./timeline/TimelinePanel";

registerPanel({ id: "media-pool", titleKey: "panels.mediaPool", component: MediaPoolPanel });
registerPanel({
  id: "preview",
  titleKey: "panels.preview",
  component: PreviewPanel,
  showTitle: true,
});
registerPanel({ id: "inspector", titleKey: "panels.inspector", component: InspectorPanel });
registerPanel({ id: "timeline", titleKey: "panels.timeline", component: TimelinePanel });
