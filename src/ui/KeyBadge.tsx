import { useTranslation } from "react-i18next";
import { chordLabels } from "./keys";

/** Tastenkombination als Badges („Strg“ „Umschalt“ „B“). */
export function KeyBadge({ chord, className }: { chord: string; className?: string }) {
  const { i18n } = useTranslation();
  return (
    <span className={["key-chord", className ?? ""].join(" ").trim()}>
      {chordLabels(chord, i18n.language).map((k, i) => (
        <kbd key={i} className="key-badge">
          {k}
        </kbd>
      ))}
    </span>
  );
}
