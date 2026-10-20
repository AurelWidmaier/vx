import { Info } from "lucide-react";
import { Tooltip } from "./Tooltip";

/** Kleines ⓘ: Erklärungen nur auf Nachfrage (Hover/Fokus), statt Text im Panel. */
export function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip label={text}>
      <span className="info-tip" tabIndex={0} aria-label={text}>
        <Info size={13} strokeWidth={2} aria-hidden />
      </span>
    </Tooltip>
  );
}
