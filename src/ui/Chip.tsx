import { Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";

/** Auswählbarer Chip („Maske 1 · Rechteck“), optional entfernbar. */
export function Chip({
  label,
  selected,
  onSelect,
  onRemove,
}: {
  label: string;
  selected?: boolean;
  onSelect?(): void;
  onRemove?(): void;
}) {
  const { t } = useTranslation();
  return (
    <span className={["chip", selected ? "is-selected" : ""].join(" ").trim()}>
      <button type="button" className="chip__main" aria-pressed={selected} onClick={onSelect}>
        {label}
      </button>
      {onRemove && (
        <button
          type="button"
          className="chip__remove"
          aria-label={t("ui.remove", { name: label })}
          onClick={onRemove}
        >
          <X size={12} strokeWidth={2.5} />
        </button>
      )}
    </span>
  );
}

/** Runder „+“-Knopf neben Chips. */
export function AddChip({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button type="button" className="chip-add" aria-label={label} title={label} onClick={onClick}>
      <Plus size={14} strokeWidth={2} />
    </button>
  );
}
