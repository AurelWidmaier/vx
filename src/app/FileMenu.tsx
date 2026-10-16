import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { goHome, openProjectDialog, saveProject, saveProjectAs } from "../editor/project-actions";

const ITEMS = [
  { key: "file.home", shortcut: "Strg+N", run: goHome },
  { key: "file.open", shortcut: "Strg+O", run: openProjectDialog },
  { key: "file.save", shortcut: "Strg+S", run: saveProject },
  { key: "file.saveAs", shortcut: "Strg+Umschalt+S", run: saveProjectAs },
] as const;

/** Schlichtes Datei-Menü in der Titelleiste. */
export function FileMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu" ref={root}>
      <button
        type="button"
        className="menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t("file.menu")}
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="menu__popup" role="menu">
          {ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={() => {
                setOpen(false);
                void item.run();
              }}
            >
              <span>{t(item.key)}</span>
              <span className="menu__shortcut">{item.shortcut}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
