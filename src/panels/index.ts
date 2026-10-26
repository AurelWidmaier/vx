// Meldet alle eingebauten Panels an. Neue Panels: Ordner anlegen und hier registrieren.
import { registerPanel } from "../app/panel-registry";
import { ColorClipsPanel } from "./color/ColorClipsPanel";
import { ColorStillsPanel } from "./color/ColorPlaceholders";
import { ScopesPanel } from "./color/ScopesPanel";
import { GradingPanel } from "./color/GradingPanel";
import { InspectorPanel } from "./inspector/InspectorPanel";
import { MediaPoolPanel } from "./media-pool/MediaPoolPanel";
import { PreviewPanel } from "./preview/PreviewPanel";
import { TimelinePanel } from "./timeline/TimelinePanel";

registerPanel({ id: "media-pool", titleKey: "panels.mediaPool", component: MediaPoolPanel });
registerPanel({ id: "preview", titleKey: "panels.preview", component: PreviewPanel });
registerPanel({ id: "inspector", titleKey: "panels.inspector", component: InspectorPanel });
registerPanel({ id: "timeline", titleKey: "panels.timeline", component: TimelinePanel });
// Farb-Workspace
registerPanel({ id: "color-grading", titleKey: "panels.colorGrading", component: GradingPanel });
registerPanel({ id: "color-clips", titleKey: "panels.colorClips", component: ColorClipsPanel });
registerPanel({
  id: "color-scopes",
  titleKey: "panels.colorScopes",
  component: ScopesPanel,
});
registerPanel({
  id: "color-stills",
  titleKey: "panels.colorStills",
  component: ColorStillsPanel,
  showTitle: true,
});
