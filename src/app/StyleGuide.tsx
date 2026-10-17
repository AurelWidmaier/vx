import {
  ArrowLeft,
  Copy,
  FolderInput,
  Clipboard,
  Bold,
  Brush,
  Circle,
  Film,
  Magnet,
  PenTool,
  Rows2,
  Scissors,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, type ButtonVariant } from "../ui/Button";
import { Checkbox } from "../ui/Checkbox";
import { AddChip, Chip } from "../ui/Chip";
import { Dialog } from "../ui/Dialog";
import { EmptyState, ProgressBar, Skeleton } from "../ui/Feedback";
import { openContextMenu, openMenuAt, type MenuEntry } from "../ui/menu-store";
import { toast } from "../ui/toast-store";
import { PropertyRow } from "../ui/PropertyRow";
import { Section as PanelSection } from "../ui/Section";
import { Select } from "../ui/Select";
import { Tabs } from "../ui/Tabs";
import { Tile, TileGroup } from "../ui/Tile";
import { Dial } from "../ui/Dial";
import { KeyframeButton, type KeyframeState } from "../ui/KeyframeButton";
import { NumberField } from "../ui/NumberField";
import { ResetButton } from "../ui/ResetButton";
import { Slider } from "../ui/Slider";
import type { NumberSpec } from "../ui/value";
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
      <Values />
      <PanelDemo />
      <Overlays />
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

const SPECS = {
  scale: { min: 0, max: 500, step: 1 },
  volume: { min: -60, max: 20, step: 0.1 },
  speed: { min: 0.1, max: 100, step: 0.01, scale: "log" },
  temperature: { min: -100, max: 100, step: 1 },
  position: { min: -10000, max: 10000, step: 1 },
  rotation: { min: -36000, max: 36000, step: 0.01 },
} satisfies Record<string, NumberSpec>;

/** Eine Eigenschaftszeile wie im Inspector: Label, Slider, Zahl, Raute (PropertyRow folgt in 1.5). */
function ValueRow({
  label,
  spec,
  initial,
  unit,
  detents,
  origin,
  gradient,
  disabled,
}: {
  label: string;
  spec: NumberSpec;
  initial: number;
  unit?: string;
  detents?: number[];
  origin?: number;
  gradient?: string;
  disabled?: boolean;
}) {
  const [v, setV] = useState(initial);
  const [kf, setKf] = useState<KeyframeState>("none");
  return (
    <div className="styleguide__value-row">
      <span className="styleguide__value-label">{label}</span>
      <div className="styleguide__value-controls">
        <Slider
          value={v}
          spec={spec}
          defaultValue={initial}
          detents={detents}
          origin={origin}
          gradient={gradient}
          ariaLabel={label}
          disabled={disabled}
          onChange={setV}
        />
        <NumberField
          value={v}
          spec={spec}
          unit={unit}
          ariaLabel={label}
          disabled={disabled}
          onChange={setV}
        />
        <KeyframeButton
          state={kf}
          hasPrev={kf !== "none"}
          hasNext={false}
          disabled={disabled}
          onToggle={() => setKf(kf === "on" ? "animated" : "on")}
          onPrev={() => {}}
          onNext={() => {}}
        />
      </div>
    </div>
  );
}

function Values() {
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [rot, setRot] = useState(0);
  return (
    <Section title="Werte: Slider, Zahlenfeld, Drehrad, Keyframe-Raute, Zurücksetzen">
      <div className="styleguide__values">
        <div className="styleguide__value-row">
          <span className="styleguide__value-label styleguide__value-label--head">Verwandeln</span>
          <span style={{ display: "flex", gap: "var(--sp-1)", alignItems: "center" }}>
            <ResetButton
              isDefault={x === 0 && y === 0 && rot === 0}
              onReset={() => {
                setX(0);
                setY(0);
                setRot(0);
              }}
            />
            <KeyframeButton
              state="animated"
              hasPrev
              hasNext
              onToggle={() => {}}
              onPrev={() => {}}
              onNext={() => {}}
            />
          </span>
        </div>
        <ValueRow label="Größe" spec={SPECS.scale} initial={100} unit="%" detents={[100]} />
        <ValueRow
          label="Lautstärke"
          spec={SPECS.volume}
          initial={0}
          unit="dB"
          detents={[0]}
          origin={0}
        />
        <ValueRow
          label="Geschwindigkeit"
          spec={SPECS.speed}
          initial={1}
          unit="x"
          detents={[0.5, 1, 2, 5, 10]}
        />
        <ValueRow
          label="Temperatur"
          spec={SPECS.temperature}
          initial={0}
          detents={[0]}
          gradient="linear-gradient(90deg, var(--marker-blue), var(--surface-hover) 50%, var(--marker-yellow))"
        />
        <ValueRow label="Deaktiviert" spec={SPECS.scale} initial={40} unit="%" disabled />
        <div className="styleguide__value-row">
          <span className="styleguide__value-label">Position</span>
          <div className="styleguide__value-controls">
            <NumberField
              value={x}
              spec={SPECS.position}
              prefix="X"
              ariaLabel="Position X"
              onChange={setX}
            />
            <NumberField
              value={y}
              spec={SPECS.position}
              prefix="Y"
              ariaLabel="Position Y"
              onChange={setY}
            />
          </div>
        </div>
        <div className="styleguide__value-row">
          <span className="styleguide__value-label">Drehen</span>
          <div className="styleguide__value-controls">
            <NumberField
              value={rot}
              spec={SPECS.rotation}
              unit="°"
              ariaLabel="Drehen"
              onChange={setRot}
            />
            <Dial value={rot} ariaLabel="Drehen" onChange={setRot} />
          </div>
        </div>
        <div className="styleguide__value-row">
          <span className="styleguide__value-label">Rauten</span>
          <div className="styleguide__value-controls">
            <KeyframeButton
              state="none"
              hasPrev={false}
              hasNext={false}
              onToggle={() => {}}
              onPrev={() => {}}
              onNext={() => {}}
            />
            <span className="styleguide__label">nicht animiert</span>
            <KeyframeButton
              state="animated"
              hasPrev
              hasNext
              onToggle={() => {}}
              onPrev={() => {}}
              onNext={() => {}}
            />
            <span className="styleguide__label">animiert</span>
            <KeyframeButton
              state="on"
              hasPrev
              hasNext={false}
              onToggle={() => {}}
              onPrev={() => {}}
              onNext={() => {}}
            />
            <span className="styleguide__label">Keyframe am Kopf</span>
          </div>
        </div>
      </div>
    </Section>
  );
}

const MASK_SHAPES = [
  ["split", "Teilen", Rows2],
  ["filmstrip", "Filmstreifen", Film],
  ["circle", "Kreis", Circle],
  ["rect", "Rechteck", Square],
  ["text", "Text", Type],
  ["brush", "Pinsel", Brush],
  ["pen", "Stift", PenTool],
] as const;

/** Nachbau eines Eigenschaften-Panels nur aus Bausteinen (Abnahme von Schritt 1.5). */
function PanelDemo() {
  const [tab, setTab] = useState<"video" | "audio" | "speed" | "anim" | "adjust" | "ai">("video");
  const [sub, setSub] = useState<"basic" | "bg" | "mask" | "retouch">("basic");
  const [scale, setScale] = useState(100);
  const [uniform, setUniform] = useState(true);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [rot, setRot] = useState(0);
  const [maskOn, setMaskOn] = useState(true);
  const [shape, setShape] = useState<string>("rect");
  const [masks, setMasks] = useState(["Maske 1 · Rechteck"]);
  const [selectedMask, setSelectedMask] = useState(0);
  const [direction, setDirection] = useState<"both" | "forward" | "backward">("both");
  return (
    <Section title="Panel-Aufbau: Tabs, Abschnitt, Eigenschaftszeile, Auswahl, Chips, Kacheln">
      <div className="styleguide__panel">
        <Tabs
          variant="text"
          ariaLabel="Eigenschaften"
          value={tab}
          onChange={setTab}
          items={[
            { value: "video", label: "Video" },
            { value: "audio", label: "Audio" },
            { value: "speed", label: "Geschw." },
            { value: "anim", label: "Animation" },
            { value: "adjust", label: "Anpassen" },
            { value: "ai", label: "KI", disabled: true },
          ]}
        />
        <Tabs
          ariaLabel="Video"
          value={sub}
          onChange={setSub}
          items={[
            { value: "basic", label: "Einfach" },
            { value: "bg", label: "Hintergrund entfernen" },
            { value: "mask", label: "Maske" },
            { value: "retouch", label: "Retuschieren" },
          ]}
        />
        <PanelSection
          title="Verwandeln"
          actions={
            <>
              <ResetButton
                isDefault={scale === 100 && x === 0 && y === 0 && rot === 0}
                onReset={() => {
                  setScale(100);
                  setX(0);
                  setY(0);
                  setRot(0);
                }}
              />
              <KeyframeButton
                state="none"
                hasPrev={false}
                hasNext={false}
                onToggle={() => {}}
                onPrev={() => {}}
                onNext={() => {}}
              />
            </>
          }
        >
          <PropertyRow
            label="Größe"
            layout="stacked"
            trailing={
              <KeyframeButton
                state="none"
                hasPrev={false}
                hasNext={false}
                onToggle={() => {}}
                onPrev={() => {}}
                onNext={() => {}}
              />
            }
          >
            <Slider
              value={scale}
              spec={SPECS.scale}
              defaultValue={100}
              detents={[100]}
              ariaLabel="Größe"
              onChange={setScale}
            />
            <NumberField
              value={scale}
              spec={SPECS.scale}
              unit="%"
              ariaLabel="Größe"
              onChange={setScale}
            />
          </PropertyRow>
          <PropertyRow label="Einheitliche Skalierung" layout="split">
            <Switch checked={uniform} onChange={setUniform} ariaLabel="Einheitliche Skalierung" />
          </PropertyRow>
          <PropertyRow
            label="Position"
            trailing={
              <KeyframeButton
                state="on"
                hasPrev
                hasNext={false}
                onToggle={() => {}}
                onPrev={() => {}}
                onNext={() => {}}
              />
            }
          >
            <NumberField
              value={x}
              spec={SPECS.position}
              prefix="X"
              ariaLabel="Position X"
              size={4}
              onChange={setX}
            />
            <NumberField
              value={y}
              spec={SPECS.position}
              prefix="Y"
              ariaLabel="Position Y"
              size={4}
              onChange={setY}
            />
          </PropertyRow>
          <PropertyRow
            label="Drehen"
            trailing={
              <KeyframeButton
                state="none"
                hasPrev={false}
                hasNext={false}
                onToggle={() => {}}
                onPrev={() => {}}
                onNext={() => {}}
              />
            }
          >
            <NumberField
              value={rot}
              spec={SPECS.rotation}
              unit="°"
              ariaLabel="Drehen"
              onChange={setRot}
            />
            <Dial value={rot} ariaLabel="Drehen" onChange={setRot} />
          </PropertyRow>
        </PanelSection>
        <PanelSection
          title="Maske"
          enabled={maskOn}
          onEnabledChange={setMaskOn}
          actions={<ResetButton isDefault onReset={() => {}} />}
        >
          <div
            style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}
          >
            {masks.map((m, i) => (
              <Chip
                key={m}
                label={m}
                selected={i === selectedMask}
                onSelect={() => setSelectedMask(i)}
                onRemove={
                  masks.length > 1 ? () => setMasks(masks.filter((_, j) => j !== i)) : undefined
                }
              />
            ))}
            <AddChip
              label="Maske hinzufügen"
              onClick={() => setMasks([...masks, `Maske ${masks.length + 1} · Kreis`])}
            />
          </div>
          <TileGroup ariaLabel="Maskenform">
            {MASK_SHAPES.map(([value, label, Icon]) => (
              <Tile
                key={value}
                label={label}
                selected={shape === value}
                onSelect={() => setShape(value)}
              >
                <Icon size={22} strokeWidth={1.5} />
              </Tile>
            ))}
          </TileGroup>
          <PropertyRow label="Richtung" htmlFor="sg-direction">
            <Select
              id="sg-direction"
              value={direction}
              onChange={setDirection}
              options={[
                { value: "both", label: "Beide" },
                { value: "forward", label: "Vorwärts" },
                { value: "backward", label: "Rückwärts" },
              ]}
            />
          </PropertyRow>
        </PanelSection>
      </div>
    </Section>
  );
}

const DEMO_MENU: MenuEntry[] = [
  {
    label: "Kopieren",
    icon: Copy,
    shortcut: "Mod+C",
    onSelect: () => toast({ kind: "info", title: "Kopiert" }),
  },
  { label: "Einfügen", icon: Clipboard, shortcut: "Mod+V", disabled: true, onSelect: () => {} },
  { kind: "separator" },
  {
    label: "Teilen",
    icon: Scissors,
    shortcut: "Mod+B",
    onSelect: () => toast({ kind: "info", title: "Geteilt" }),
  },
  { label: "Hauptspurmagnet", checked: true, shortcut: "P", onSelect: () => {} },
  {
    kind: "submenu",
    label: "Geschwindigkeit",
    items: [
      { label: "0,5×", onSelect: () => toast({ kind: "info", title: "0,5×" }) },
      { label: "1×", checked: true, onSelect: () => {} },
      { label: "2×", onSelect: () => toast({ kind: "info", title: "2×" }) },
    ],
  },
  { kind: "separator" },
  {
    label: "Löschen",
    icon: Trash2,
    shortcut: "Backspace",
    danger: true,
    onSelect: () => toast({ kind: "warning", title: "Gelöscht" }),
  },
];

function Overlays() {
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState("Mein Projekt");
  return (
    <Section title="Menü, Dialog, Toast, Skeleton, Fortschritt, Leerzustand">
      <div style={{ display: "flex", gap: "var(--sp-3)", flexWrap: "wrap", alignItems: "center" }}>
        <div
          className="styleguide__context-target"
          onContextMenu={(e) => openContextMenu(e, DEMO_MENU)}
        >
          Rechtsklick hier
        </div>
        <Button onClick={(e) => openMenuAt(e.currentTarget, DEMO_MENU)}>Menü öffnen</Button>
        <Button onClick={() => setDialog(true)}>Dialog öffnen</Button>
        <Button
          onClick={() =>
            toast({
              kind: "success",
              title: "Export fertig",
              message: "Video.mp4 · 9,3 s",
              action: { label: "Im Explorer zeigen", run: () => {} },
            })
          }
        >
          Toast Erfolg
        </Button>
        <Button
          onClick={() =>
            toast({
              kind: "error",
              title: "Export fehlgeschlagen",
              message: "Prüfe den freien Speicherplatz.",
            })
          }
        >
          Toast Fehler
        </Button>
        <Button
          onClick={() =>
            toast({
              kind: "warning",
              title: "Proxy wird erstellt",
              message: "Die Vorschau nutzt bis dahin das Original.",
            })
          }
        >
          Toast Warnung
        </Button>
        <Button onClick={() => toast({ kind: "info", title: "Automatisch gespeichert" })}>
          Toast Info
        </Button>
      </div>
      <h3>Skeleton und Fortschritt</h3>
      <div style={{ display: "flex", gap: "var(--sp-3)", alignItems: "center" }}>
        <Skeleton width={96} height={54} />
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", width: 220 }}>
          <Skeleton width="80%" height={10} />
          <Skeleton width="50%" height={10} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", width: 240 }}>
          <ProgressBar value={0.42} ariaLabel="Export" />
          <ProgressBar ariaLabel="Analyse" />
        </div>
      </div>
      <h3>Leerzustand</h3>
      <div
        style={{ width: 320, border: "1px dashed var(--line-strong)", borderRadius: "var(--r-md)" }}
      >
        <EmptyState
          icon={FolderInput}
          title="Noch keine Medien"
          text="Importiere Videos, Fotos oder Musik – oder ziehe Dateien hierher."
          action={<Button variant="primary">Medien importieren</Button>}
        />
      </div>
      {dialog && (
        <Dialog
          title="Projekt umbenennen"
          onClose={() => setDialog(false)}
          footer={
            <>
              <Button onClick={() => setDialog(false)}>Abbrechen</Button>
              <Button variant="primary" onClick={() => setDialog(false)}>
                Speichern
              </Button>
            </>
          }
        >
          <label className="styleguide__label" htmlFor="sg-name">
            Name
          </label>
          <input
            id="sg-name"
            className="styleguide__input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Dialog>
      )}
    </Section>
  );
}
