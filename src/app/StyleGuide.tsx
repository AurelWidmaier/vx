import { ArrowLeft, Bold, Magnet, Scissors, Trash2, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, type ButtonVariant } from "../ui/Button";
import { Checkbox } from "../ui/Checkbox";
import { IconButton } from "../ui/IconButton";
import { KeyBadge } from "../ui/KeyBadge";
import { Switch } from "../ui/Switch";
import { useUi } from "./ui-store";

/**
 * Interne Style-Guide-Seite (nur im Dev-Modus): alle UI-Bausteine in allen Zuständen und alle
 * Design-Tokens. Dient als visuelle Abnahme; Texte hier sind bewusst nicht übersetzt.
 */
export function StyleGuide() {
  const setView = useUi((s) => s.setView);
  return (
    <main className="styleguide">
      <header className="styleguide__header">
        <IconButton icon={ArrowLeft} label="Zurück" onClick={() => setView("home")} />
        <h1>Style-Guide</h1>
        <span className="styleguide__hint">nur Dev · Strg+Alt+Umschalt+G</span>
      </header>
      <Tokens />
      <Buttons />
      <IconButtons />
      <Toggles />
      <Keys />
    </main>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="styleguide__section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const STATES = [
  ["normal", ""],
  ["hover", "is-hover"],
  ["gedrückt", "is-pressed"],
  ["fokus", "is-focus"],
] as const;

function Swatches({ names }: { names: string[] }) {
  return (
    <div className="styleguide__swatches">
      {names.map((n) => (
        <div key={n} className="styleguide__swatch">
          <span style={{ background: `var(${n})` }} />
          <code>{n}</code>
        </div>
      ))}
    </div>
  );
}

function Tokens() {
  return (
    <Section title="Tokens">
      <h3>Flächen und Linien</h3>
      <Swatches
        names={[
          "--surface-0",
          "--surface-1",
          "--surface-2",
          "--surface-input",
          "--surface-hover",
          "--surface-active",
          "--line-subtle",
          "--line-strong",
        ]}
      />
      <h3>Text, Akzent, Status</h3>
      <Swatches
        names={[
          "--text-1",
          "--text-2",
          "--text-3",
          "--accent",
          "--accent-hover",
          "--accent-pressed",
          "--ok",
          "--warn",
          "--error",
          "--info",
        ]}
      />
      <h3>Clips und Marker</h3>
      <Swatches
        names={[
          "--clip-video",
          "--clip-audio",
          "--clip-image",
          "--clip-text",
          "--clip-effect",
          "--clip-adjust",
          "--marker-red",
          "--marker-orange",
          "--marker-yellow",
          "--marker-green",
          "--marker-cyan",
          "--marker-blue",
          "--marker-purple",
          "--marker-pink",
        ]}
      />
      <h3>Schrift</h3>
      <div className="styleguide__type">
        <span style={{ fontSize: "var(--fs-14)", fontWeight: 600 }}>14 · Titel</span>
        <span style={{ fontSize: "var(--fs-13)" }}>13 · Hervorgehoben</span>
        <span style={{ fontSize: "var(--fs-12)" }}>12 · Standard-Text der Oberfläche</span>
        <span style={{ fontSize: "var(--fs-11)", color: "var(--text-2)" }}>
          11 · Hinweise, Badges
        </span>
        <span className="styleguide__mono">00:01:01;00 · 100% · −6.0 dB · 1.00x</span>
      </div>
    </Section>
  );
}

function Buttons() {
  const variants: ButtonVariant[] = ["primary", "secondary", "ghost", "danger"];
  return (
    <Section title="Button">
      <div className="styleguide__grid" style={{ gridTemplateColumns: "100px repeat(5, auto)" }}>
        <span />
        {STATES.map(([label]) => (
          <span key={label} className="styleguide__label">
            {label}
          </span>
        ))}
        <span className="styleguide__label">deaktiviert</span>
        {variants.map((v) => (
          <Row key={v} label={v}>
            {STATES.map(([label, cls]) => (
              <Button
                key={label}
                variant={v}
                className={cls}
                icon={v === "danger" ? Trash2 : undefined}
              >
                {v === "primary" ? "Exportieren" : v === "danger" ? "Löschen" : "Abbrechen"}
              </Button>
            ))}
            <Button variant={v} disabled>
              Deaktiviert
            </Button>
          </Row>
        ))}
        <Row label="klein">
          {STATES.map(([label, cls]) => (
            <Button key={label} size="sm" className={cls}>
              Spur
            </Button>
          ))}
          <Button size="sm" disabled>
            Spur
          </Button>
        </Row>
      </div>
    </Section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="styleguide__label">{label}</span>
      {children}
    </>
  );
}

function IconButtons() {
  return (
    <Section title="Icon-Button (mit Tooltip und Taste)">
      <div className="styleguide__grid" style={{ gridTemplateColumns: "100px repeat(6, auto)" }}>
        <span />
        {STATES.map(([label]) => (
          <span key={label} className="styleguide__label">
            {label}
          </span>
        ))}
        <span className="styleguide__label">aktiv</span>
        <span className="styleguide__label">deaktiviert</span>
        <Row label="normal">
          {STATES.map(([label, cls]) => (
            <IconButton
              key={label}
              icon={Scissors}
              label="Teilen"
              shortcut="Mod+B"
              className={cls}
            />
          ))}
          <IconButton icon={Magnet} label="Hauptspurmagnet" shortcut="P" active />
          <IconButton icon={Trash2} label="Löschen" shortcut="Backspace" disabled />
        </Row>
        <Row label="klein">
          {STATES.map(([label, cls]) => (
            <IconButton
              key={label}
              icon={Undo2}
              label="Rückgängig"
              shortcut="Mod+Z"
              size="sm"
              className={cls}
            />
          ))}
          <IconButton icon={Bold} label="Fett" size="sm" active />
          <IconButton icon={Undo2} label="Rückgängig" size="sm" disabled />
        </Row>
      </div>
    </Section>
  );
}

function Toggles() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [checked, setChecked] = useState(true);
  const [unchecked, setUnchecked] = useState(false);
  return (
    <Section title="Schalter und Kontrollkästchen">
      <div className="styleguide__grid" style={{ gridTemplateColumns: "100px repeat(5, auto)" }}>
        <span />
        <span className="styleguide__label">an</span>
        <span className="styleguide__label">aus</span>
        <span className="styleguide__label">hover</span>
        <span className="styleguide__label">fokus</span>
        <span className="styleguide__label">deaktiviert</span>
        <Row label="Schalter">
          <Switch checked={on} onChange={setOn} ariaLabel="an" />
          <Switch checked={off} onChange={setOff} ariaLabel="aus" />
          <Switch checked={false} onChange={() => {}} ariaLabel="hover" className="is-hover" />
          <span className="is-focus" style={{ borderRadius: 9, lineHeight: 0 }}>
            <Switch checked onChange={() => {}} ariaLabel="fokus" />
          </span>
          <Switch checked onChange={() => {}} ariaLabel="deaktiviert" disabled />
        </Row>
        <Row label="Kästchen">
          <Checkbox checked={checked} onChange={setChecked} label="Einfach" />
          <Checkbox checked={unchecked} onChange={setUnchecked} label="Maske" />
          <Checkbox checked={false} onChange={() => {}} label="Hover" className="is-hover" />
          <Checkbox checked onChange={() => {}} label="Fokus" className="is-focus" />
          <Checkbox checked onChange={() => {}} label="Aus" disabled />
        </Row>
        <Row label="gemischt">
          <Checkbox checked={false} indeterminate onChange={() => {}} label="Alle" />
          <span />
          <span />
          <span />
          <span />
        </Row>
      </div>
      <div style={{ width: 320, marginTop: "var(--sp-4)" }}>
        <Switch
          checked={on}
          onChange={setOn}
          label="Einheitliche Skalierung"
          className="styleguide__wide"
        />
      </div>
    </Section>
  );
}

function Keys() {
  return (
    <Section title="Tasten-Badges">
      <div className="styleguide__keys">
        {[
          "Mod+B",
          "Mod+Shift+B",
          "Space",
          "Backspace",
          "Shift+ArrowLeft",
          "Alt+Shift++",
          "Mod+;",
          "[",
          "Alt+Wheel",
          "Shift+Click",
        ].map((c) => (
          <span key={c} className="styleguide__key">
            <KeyBadge chord={c} />
            <code>{c}</code>
          </span>
        ))}
      </div>
    </Section>
  );
}
