import { Check, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SelectProps<T extends string> {
  value: T;
  options: readonly SelectOption<NoInfer<T>>[];
  onChange(value: NoInfer<T>): void;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Auswahlliste im eigenen Stil (statt der Browser-Liste). Tastatur: Enter/Leertaste/↓ öffnet,
 * ↑/↓/Pos1/Ende wählen, Enter übernimmt, Esc/Tab schließt, Buchstaben springen zum ersten Treffer.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  id,
  disabled,
  className,
}: SelectProps<T>) {
  const listId = useId();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const current = options.find((o) => o.value === value);

  const openList = useCallback(() => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  }, [options, value]);

  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    setOpen(false);
    button?.focus();
    if (o.value !== value) onChange(o.value);
  };

  const move = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) {
      if (!options[i].disabled) return i;
    }
    return from;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === "ArrowDown") setActive((a) => move(a, 1));
    else if (e.key === "ArrowUp") setActive((a) => move(a, -1));
    else if (e.key === "Home") setActive(move(-1, 1));
    else if (e.key === "End") setActive(move(options.length, -1));
    else if (e.key === "Enter" || e.key === " ") choose(active);
    else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Tab") return;
    } else if (e.key.length === 1) {
      const k = e.key.toLowerCase();
      const hit = options.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(k));
      if (hit >= 0) setActive(hit);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      <button
        ref={setButton}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        className={["select-box", open ? "is-open" : "", className ?? ""]
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span className="select-box__value">{current?.label ?? value}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
      </button>
      {open &&
        button &&
        createPortal(
          <SelectList
            id={listId}
            anchor={button}
            options={options}
            value={value}
            active={active}
            onHover={setActive}
            onChoose={choose}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function SelectList<T extends string>({
  id,
  anchor,
  options,
  value,
  active,
  onHover,
  onChoose,
  onClose,
}: {
  id: string;
  anchor: HTMLElement;
  options: readonly SelectOption<NoInfer<T>>[];
  value: T;
  active: number;
  onHover(i: number): void;
  onChoose(i: number): void;
  onClose(): void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  // Unter dem Feld in voller Breite; passt es nicht, darüber.
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const a = anchor.getBoundingClientRect();
    const h = list.getBoundingClientRect().height;
    const below = a.bottom + 4 + h <= window.innerHeight - 4;
    setPos({ left: a.left, top: below ? a.bottom + 4 : a.top - 4 - h, width: a.width });
  }, [anchor]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({
      block: "nearest",
    });
  }, [active]);

  // Klick außerhalb oder Scrollen schließt.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor, onClose]);

  return (
    <ul
      ref={ref}
      id={id}
      role="listbox"
      className="select-list"
      style={
        pos
          ? { left: pos.left, top: pos.top, minWidth: pos.width }
          : { visibility: "hidden", left: 0, top: 0 }
      }
    >
      {options.map((o, i) => (
        <li
          key={o.value}
          id={`${id}-${i}`}
          data-index={i}
          role="option"
          aria-selected={o.value === value}
          aria-disabled={o.disabled}
          className={["select-list__option", i === active ? "is-active" : ""].join(" ").trim()}
          onPointerEnter={() => !o.disabled && onHover(i)}
          onClick={() => onChoose(i)}
        >
          <span className="select-list__check">
            {o.value === value && <Check size={12} strokeWidth={2.5} />}
          </span>
          {o.label}
        </li>
      ))}
    </ul>
  );
}
