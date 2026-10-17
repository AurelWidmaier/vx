import { useUi } from "../../app/ui-store";
import { ClipInspector } from "./ClipInspector";
import { ProjectDetails } from "./ProjectDetails";

/**
 * Inspector: ohne Auswahl die „Einzelheiten“ des Projekts (Vorlage 174653.png), mit ausgewählten
 * Clips deren Eigenschaften (Vorlage 174745.png).
 */
export function InspectorPanel() {
  const selected = useUi((s) => s.selectedClips);
  return selected.length > 0 ? <ClipInspector selected={selected} /> : <ProjectDetails />;
}
