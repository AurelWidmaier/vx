import { Check, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { KeyBadge } from "./KeyBadge";
import { useMenu, type MenuAnchor, type MenuEntry } from "./menu-store";

/** Einmal in der App eingebunden: zeigt das offene Menü. */
export function MenuHost() {
  const open = useMenu((s) => s.open);
  const close = useMenu((s) => s.close);
  if (!open) return null;
  return createPortal(
    <MenuList items={open.items} anchor={open.anchor} depth={0} onClose={close} />,
    document.body,
  );
}

function isActionable(e: MenuEntry): boolean {
  return e.kind !== "separator" && !e.disabled;
}

function MenuList({
  items,
  anchor,
  depth,
  onClose,
  onBack,
}: {
  items: MenuEntry[];
  anchor: MenuAnchor;
  depth: number;
  onClose(): void;
  /** Untermenü: ← bzw. Esc kehrt zum übergeordneten Menü zurück. */
  onBack?(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const [sub, setSub] = useState<number | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Position: am Punkt bzw. am Element, im Fenster gehalten (nach links/oben ausweichen).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let x: number;
    let y: number;
    const target =
      "element" in anchor
        ? anchor.element
        : "id" in anchor
          ? document.getElementById(anchor.id)
          : null;
    if ("x" in anchor) {
      x = anchor.x;
      y = anchor.y;
    } else if (target) {
      const a = target.getBoundingClientRect();
      if (anchor.align === "right") {
        x = a.right + 2;
        y = a.top - 4;
        if (x + r.width > window.innerWidth - 4) x = a.left - r.width - 2;
      } else {
        x = a.left;
        y = a.bottom + 4;
      }
    } else {
      x = 0;
      y = 0;
    }
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [anchor]);

  // Erst fokussieren, wenn sichtbar (während des Ausmessens ist das Menü `visibility: hidden`).
  const placed = pos !== null;
  useEffect(() => {
    if (placed) ref.current?.focus();
  }, [placed]);

  // Klick außerhalb, Scrollen, Fensterwechsel schließen (nur das oberste Menü hört zu).
  useEffect(() => {
    if (depth > 0) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(".menu")) onClose();
    };
    const onScroll = (e: Event) => {
      if (!(e.target as Element).closest?.(".menu")) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [depth, onClose]);

  const step = (from: number, dir: 1 | -1) => {
    for (let n = 1; n <= items.length; n++) {
      const i = (from + dir * n + items.length * 2) % items.length;
      if (isActionable(items[i])) return i;
    }
    return from;
  };

  const activate = (i: number) => {
    const entry = items[i];
    if (!entry || !isActionable(entry)) return;
    if (entry.kind === "submenu") {
      setSub(i);
      return;
    }
    if (entry.kind === "separator") return;
    onClose();
    entry.onSelect();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (sub !== null) return; // Untermenü hat den Fokus
    if (e.key === "ArrowDown") setActive((a) => step(a, 1));
    else if (e.key === "ArrowUp") setActive((a) => step(a < 0 ? 0 : a, -1));
    else if (e.key === "Home") setActive(step(-1, 1));
    else if (e.key === "End") setActive(step(0, -1));
    else if (e.key === "Enter" || e.key === " ") activate(active);
    else if (e.key === "ArrowRight" && items[active]?.kind === "submenu") setSub(active);
    else if ((e.key === "ArrowLeft" || e.key === "Escape") && onBack) onBack();
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key.length === 1) {
      const k = e.key.toLowerCase();
      const hit = items.findIndex(
        (it) => isActionable(it) && "label" in it && it.label.toLowerCase().startsWith(k),
      );
      if (hit >= 0) setActive(hit);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className="menu"
      aria-activedescendant={active >= 0 ? `menu-${depth}-${active}` : undefined}
      style={pos ?? { visibility: "hidden", left: 0, top: 0 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((entry, i) => {
        if (entry.kind === "separator")
          return <div key={i} role="separator" className="menu__separator" />;
        const Icon = entry.icon;
        const isSub = entry.kind === "submenu";
        return (
          <div
            key={i}
            id={`menu-${depth}-${i}`}
            role={!isSub && entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={!isSub ? entry.checked : undefined}
            aria-disabled={entry.disabled}
            aria-haspopup={isSub ? "menu" : undefined}
            className={[
              "menu__item",
              i === active ? "is-active" : "",
              !isSub && entry.danger ? "is-danger" : "",
            ]
              .join(" ")
              .replace(/\s+/g, " ")
              .trim()}
            onPointerEnter={() => {
              if (!isActionable(entry)) return;
              setActive(i);
              setSub(isSub ? i : null);
            }}
            onClick={() => activate(i)}
          >
            <span className="menu__icon">
              {!isSub && entry.checked ? (
                <Check size={14} strokeWidth={2.5} />
              ) : Icon ? (
                <Icon size={14} strokeWidth={1.75} />
              ) : null}
            </span>
            <span className="menu__label">{entry.label}</span>
            {isSub ? (
              <ChevronRight size={14} className="menu__chevron" />
            ) : entry.shortcut ? (
              <KeyBadge chord={entry.shortcut} className="menu__shortcut" />
            ) : null}
            {isSub &&
              sub === i &&
              createPortal(
                <MenuList
                  items={entry.items}
                  anchor={{ id: `menu-${depth}-${i}`, align: "right" }}
                  depth={depth + 1}
                  onClose={onClose}
                  onBack={() => {
                    setSub(null);
                    ref.current?.focus();
                  }}
                />,
                document.body,
              )}
          </div>
        );
      })}
    </div>
  );
}
