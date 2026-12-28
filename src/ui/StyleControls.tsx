import { CaretDown, CaretUp, Eyedropper } from "@phosphor-icons/react";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { fitToText } from "../markup/edit";
import { captionsFor, captionsOf } from "../markup/measure";
import { ENDED, FILLABLE, HATCHED, HATCHES, MEASURES, SEGMENTED, TEXTUAL, type Align, type Ending, type FontName, type Hatch, type LineStyle, type MarkupKind, type MarkupStyle } from "../markup/types";
import { hatchLines } from "../markup/hatches";
import { oneStep, putMarkups } from "../state/documents";
import { get, selected, set, setSettings, styleFor, useSlice, useStore } from "../state/store";
import { showMenu } from "./ContextMenu";
import { Chevron, ICONS } from "./glyphs";

const COLORS = [
  "#ffb680", "#ffff80", "#80ff80", "#00ff80", "#80ffff", "#0080ff", "#ff80c0", "#ff80ff",
  "#ff0000", "#ffff00", "#80ff00", "#00ff40", "#00ffff", "#0080c0", "#8080c0", "#ff00ff",
  "#804040", "#ff8040", "#00ff00", "#008080", "#004080", "#8080ff", "#800040", "#ff0080",
  "#800000", "#ff8000", "#008000", "#008040", "#0000ff", "#0000a0", "#800080", "#8000ff",
  "#400000", "#804000", "#004000", "#004040", "#000080", "#000040", "#400040", "#400080",
  "#000000", "#323232", "#646464", "#969696", "#c8c8c8", "#ffffff",
];
const OWN_COLORS = 8;
type Dropper = { open: () => Promise<{ sRGBHex: string }> };
const Eyedropping = (globalThis as { EyeDropper?: new () => Dropper }).EyeDropper;
const FONT_SIZES = [6, 8, 9, 10, 12, 14, 18, 24, 36, 48, 72];

export function useStyleTarget() {
  return useSlice((s) => {
    const chosen = selected(s);
    const first = chosen[0];
    if (first) return { kind: first.kind, style: first.style, locked: chosen.every((m) => m.locked) };
    if (s.tool.kind === "draw") return { kind: s.tool.markup, style: s.tool.preset?.style ?? styleFor(s, s.tool.markup), locked: false };
    return { kind: null, style: null, locked: false };
  });
}

export function changeStyle(change: Partial<MarkupStyle>) {
  const s = get();
  const chosen = selected(s).filter((m) => !m.locked);
  if (chosen.length) return putMarkups(chosen.map((m) => fitToText({ ...m, style: { ...m.style, ...change } })));
  if (s.tool.kind !== "draw") return;
  const { markup, preset } = s.tool;
  if (preset) return set({ tool: { ...s.tool, preset: { ...preset, style: { ...preset.style, ...change } } } });
  setSettings({ styles: { ...s.settings.styles, [markup]: { ...styleFor(s, markup), ...change } } });
}

export function ColorButton({ label, value, none, onPick }: { label: string; value: string | null; none?: boolean; onPick: (color: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const own = useStore((s) => s.settings.colors);
  const pending = useRef<string | null>(null);
  const keep = (color: string) => {
    if (!COLORS.includes(color)) setSettings({ colors: [color, ...own.filter((other) => other !== color)].slice(0, OWN_COLORS) });
    onPick(color);
  };
  const show = (next: boolean) => {
    setOpen(next);
    setMore(false);
    if (!next && pending.current) keep(pending.current);
    pending.current = null;
  };
  const pick = (color: string | null) => {
    pending.current = null;
    onPick(color);
    show(false);
  };
  const drop = async () => {
    const found = await new Eyedropping!().open().catch(() => null);
    if (found) pending.current = found.sRGBHex.toLowerCase();
    show(false);
  };
  const cell = (color: string) => (
    <button key={color} className="palette-cell" aria-label={color} aria-pressed={color === value?.toLowerCase()} style={{ background: color }} onClick={() => pick(color)} />
  );
  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger className="boxed swatch-button" aria-label={label} title={label}>
        <span className={value ? "swatch" : "swatch empty"} style={value ? { background: value } : undefined} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover palette" sideOffset={4} align="start" onKeyDown={(event) => event.stopPropagation()}>
          {COLORS.map(cell)}
          {none ? <button className="palette-cell empty" aria-label="No fill" title="No fill" aria-pressed={!value} onClick={() => pick(null)} /> : <span />}
          {Eyedropping ? <button className="palette-dropper" aria-label="Eyedropper" title="Eyedropper" onClick={() => void drop()}><Eyedropper size={16} weight="fill" /></button> : <span />}
          <i className="palette-gap" />
          {own.map(cell)}
          {Array.from({ length: OWN_COLORS - own.length }, (_, i) => <span key={i} className="palette-cell blank" />)}
          <button className="palette-more" aria-label="More colors" title="More colors" aria-expanded={more} onClick={() => setMore(!more)}>{more ? <CaretUp size={10} weight="fill" /> : <CaretDown size={10} weight="fill" />}</button>
          {more && <input className="palette-custom" type="color" aria-label="Custom color" defaultValue={value ?? "#ff0000"} onInput={(event) => (pending.current = event.currentTarget.value)} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const HOLD_MS = 350;
const HOLD_STEP_MS = 40;
export const saves = (event: React.KeyboardEvent) => (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s";

type NumberProps = { label: string; value: number; min: number; max: number; step: number; digits?: number; suffix?: string; plain?: boolean; onChange: (value: number) => void };

export function NumberField({ label, value, min, max, step, digits = 0, suffix = "", plain = false, onChange }: NumberProps) {
  const [text, setText] = useState<string | null>(null);
  const put = (next: number) => onChange(Math.min(max, Math.max(min, Math.round(next * 10000) / 10000)));
  const nudge = useRef((_by: number) => {});
  nudge.current = (by) => put(value + by);
  const timer = useRef(0);
  const stop = () => {
    if (!timer.current) return;
    window.clearTimeout(timer.current);
    timer.current = 0;
    oneStep(false);
  };
  useEffect(() => stop, []);
  const held = (by: number) => ({
    onPointerDown: (event: React.PointerEvent) => {
      if (event.button !== 0 || timer.current) return;
      const again = (wait: number) => {
        timer.current = window.setTimeout(() => {
          nudge.current(by);
          again(HOLD_STEP_MS);
        }, wait);
      };
      oneStep(true);
      again(HOLD_MS);
      nudge.current(by);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onClick: (event: React.MouseEvent) => event.detail === 0 && nudge.current(by),
  });
  const commit = () => {
    const next = Number(text?.replace(suffix, ""));
    if (text?.trim() && Number.isFinite(next)) put(next);
    setText(null);
  };
  return (
    <span className={`boxed number${plain ? " plain" : ""}`}>
      {!plain && (
        <span className="spin">
          <button tabIndex={-1} aria-label={`${label} up`} {...held(step)}><CaretUp size={9} /></button>
          <button tabIndex={-1} aria-label={`${label} down`} {...held(-step)}><CaretDown size={9} /></button>
        </span>
      )}
      <input
        aria-label={label}
        title={label}
        inputMode="decimal"
        value={text ?? value.toFixed(digits) + suffix}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (saves(event)) return commit();
          event.stopPropagation();
          if (event.key === "Enter") commit();
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            put(value + (event.key === "ArrowUp" ? step : -step));
          }
        }}
      />
    </span>
  );
}

const DASHES: Record<LineStyle, string | undefined> = { solid: undefined, dashed: "9 6", dotted: "0.1 5", dashdot: "10 5 0.1 5" };
const LINES: [LineStyle, string][] = [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"], ["dashdot", "Dash dot"]];
const ENDS: [Ending, string][] = [["none", "None"], ["arrow", "Closed arrow"], ["open", "Open arrow"], ["dot", "Circle"]];

const LineSample = ({ line, width }: { line: LineStyle; width: number }) => (
  <svg width={width} height="10" aria-hidden="true">
    <path d={`M2 5H${width - 2}`} stroke="currentColor" strokeWidth="1.8" strokeLinecap={line === "solid" ? "butt" : "round"} strokeDasharray={DASHES[line]} />
  </svg>
);

const EndSample = ({ end, flip }: { end: Ending; flip: boolean }) => (
  <svg width="26" height="10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" style={flip ? { transform: "scaleX(-1)" } : undefined}>
    <path d="M2 5h20" />
    {end === "arrow" && <path d="M24 5 17 1.500v7z" fill="currentColor" stroke="none" />}
    {end === "open" && <path d="m18 1 5 4-5 4" />}
    {end === "dot" && <circle cx="21" cy="5" r="3" fill="currentColor" stroke="none" />}
  </svg>
);

function Choice<T extends string>({ label, value, options, sample, onPick }: { label: string; value: T; options: [T, string][]; sample: (value: T) => React.ReactNode; onPick: (value: T) => void }) {
  return (
    <button
      className="boxed choice"
      aria-label={label}
      title={label}
      onClick={(event) => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        showMenu(left, bottom + 2, options.map(([id, name]) => ({ label: name, detail: sample(id), checked: id === value, run: () => onPick(id) })));
      }}
    >
      {sample(value)}
      <Chevron size={13} />
    </button>
  );
}

export const LinePicker = ({ value, width }: { value: LineStyle; width: number }) => (
  <Choice label="Line style" value={value} options={LINES} sample={(line) => <LineSample line={line} width={width} />} onPick={(lineStyle) => changeStyle({ lineStyle })} />
);

export const EndPicker = ({ side, value }: { side: "start" | "end"; value: Ending | undefined }) => (
  <Choice label={side === "start" ? "Start" : "End"} value={value ?? "none"} options={ENDS} sample={(end) => <EndSample end={end} flip={side === "start"} />} onPick={(end) => changeStyle({ [side]: end })} />
);

export const FontPicker = ({ value }: { value: FontName }) => (
  <select aria-label="Font" value={value} onChange={(event) => changeStyle({ font: event.target.value as FontName })}>
    <option>Helvetica</option>
    <option>Times</option>
    <option>Courier</option>
  </select>
);

export function SizePicker({ value }: { value: number }) {
  return (
    <span className="boxed size-picker">
      <NumberField plain label="Font size" value={value} digits={Number.isInteger(value) ? 0 : 1} min={2} max={400} step={1} onChange={(fontSize) => changeStyle({ fontSize })} />
      <button
        aria-label="Font sizes"
        onClick={(event) => {
          const { left, bottom } = event.currentTarget.parentElement!.getBoundingClientRect();
          showMenu(left, bottom + 2, FONT_SIZES.map((size) => ({ label: String(size), checked: size === value, run: () => changeStyle({ fontSize: size }) })));
        }}
      >
        <Chevron size={13} />
      </button>
    </span>
  );
}

const ALIGNS: [Align, string][] = [["left", "Align Left"], ["center", "Align Center"], ["right", "Align Right"]];

const SAMPLE = { x: 0, y: 0, width: 54, height: 26 };
const HatchSample = ({ name }: { name: Hatch | null }) => (
  <svg className="hatch-sample" width={SAMPLE.width} height={SAMPLE.height} aria-hidden="true" stroke="currentColor" strokeLinecap="round">
    {name && hatchLines(name, SAMPLE, 1).map(({ d, dash, width, tint }, i) => <path key={i} d={d.map(([command, values]) => command + values.join(" ")).join("")} strokeDasharray={dash.join(" ")} strokeWidth={tint ? width * 0.8 : 1} />)}
  </svg>
);

export const HatchPicker = ({ value }: { value: Hatch | null | undefined }) => (
  <button
    className="boxed choice hatch-picker"
    aria-label="Hatch"
    onClick={(event) => {
      const { left, bottom } = event.currentTarget.getBoundingClientRect();
      const entry = (name: Hatch | null) => ({ label: name ?? "None", detail: <HatchSample name={name} />, checked: (value ?? null) === name, run: () => changeStyle({ hatch: name }) });
      showMenu(left, bottom + 2, [entry(null), "-", ...HATCHES.map(entry)]);
    }}
  >
    {value ?? "None"}
    <Chevron size={13} />
  </button>
);

export function CaptionEdit({ kind, style }: { kind: MarkupKind; style: MarkupStyle }) {
  const names = captionsFor(kind);
  const chosen = captionsOf({ kind, style });
  if (!names.length) return null;
  return (
    <Popover.Root>
      <Popover.Trigger className="button small" disabled={style.caption === false}>Edit</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover checks" aria-label="Caption" sideOffset={4} align="start" onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}>
          {names.map((name) => (
            <label key={name} className="check">
              <input type="checkbox" checked={chosen.includes(name)} onChange={(event) => changeStyle({ captions: names.filter((other) => (other === name ? event.target.checked : chosen.includes(other))) })} />
              {name}
            </label>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function FontStyles({ style }: { style: MarkupStyle }) {
  const styles: [string, boolean, React.ReactNode, Partial<MarkupStyle>][] = [
    ["Bold", style.bold, <b>B</b>, { bold: !style.bold }],
    ["Italic", style.italic, <i>I</i>, { italic: !style.italic }],
    ["Underline", !!style.underline, <u>T</u>, { underline: !style.underline }],
    ["Strikethrough", !!style.strike, <s>T</s>, { strike: !style.strike }],
    ["Superscript", style.script === "super", <span>T<sup>1</sup></span>, { script: style.script === "super" ? null : "super" }],
    ["Subscript", style.script === "sub", <span>T<sub>1</sub></span>, { script: style.script === "sub" ? null : "sub" }],
  ];
  return styles.map(([label, on, face, change]) => <button key={label} className="boxed icon letter" aria-label={label} title={label} aria-pressed={on} onClick={() => changeStyle(change)}>{face}</button>);
}

export const hatched = (kind: MarkupKind) => HATCHED.has(kind);

export const fontEntries = (kind: MarkupKind, style: MarkupStyle) => [
  { label: "Bold", checked: style.bold, run: () => changeStyle({ bold: !style.bold }) },
  { label: "Italic", checked: style.italic, run: () => changeStyle({ italic: !style.italic }) },
  { label: "Underline", checked: !!style.underline, run: () => changeStyle({ underline: !style.underline }) },
  { label: "Strikethrough", checked: !!style.strike, run: () => changeStyle({ strike: !style.strike }) },
  { label: "Superscript", checked: style.script === "super", run: () => changeStyle({ script: style.script === "super" ? null : "super" }) },
  { label: "Subscript", checked: style.script === "sub", run: () => changeStyle({ script: style.script === "sub" ? null : "sub" }) },
  ...(TEXTUAL.has(kind) ? ["-" as const, ...ALIGNS.map(([align, label]) => ({ label, checked: style.align === align, run: () => changeStyle({ align }) }))] : []),
];

export const setColor = (kind: MarkupKind, color: string | null) => color && changeStyle({ color, ...(MEASURES.has(kind) ? { textColor: color } : {}) });
export const setFill = (fill: string | null) => changeStyle({ fill });
export const writes = (kind: MarkupKind) => TEXTUAL.has(kind) || MEASURES.has(kind);
export const lined = (kind: MarkupKind) => kind !== "texthighlight" && kind !== "count";
export const styled = (kind: MarkupKind) => lined(kind) && kind !== "highlight";

export function StyleStrip() {
  const { kind, style, locked } = useStyleTarget();
  if (!kind || !style) return null;
  const Marker = ICONS["draw.highlight"]!;
  return (
    <fieldset className="strip" disabled={locked}>
      <span>Line:</span>
      <ColorButton label="Color" value={style.color} onPick={(color) => setColor(kind, color)} />
      <NumberField label="Opacity" value={style.opacity * 100} min={5} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ opacity: v / 100 })} />
      {styled(kind) && <LinePicker value={style.lineStyle} width={82} />}
      {lined(kind) && <NumberField label="Line width" value={style.lineWidth} digits={2} min={0} max={48} step={0.5} suffix=" pt" onChange={(lineWidth) => changeStyle({ lineWidth })} />}
      {ENDED.has(kind) && (
        <>
          <span>Start:</span>
          <EndPicker side="start" value={style.start} />
          <span>End:</span>
          <EndPicker side="end" value={style.end} />
        </>
      )}
      {FILLABLE.has(kind) && (
        <>
          <span>Fill:</span>
          <ColorButton label="Fill color" value={style.fill} none onPick={setFill} />
          <NumberField label="Fill opacity" value={style.fillOpacity * 100} min={0} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ fillOpacity: v / 100 })} />
        </>
      )}
      {styled(kind) && (
        <button className="boxed icon" aria-label="Highlight" title="Highlight" aria-pressed={!!style.highlight} onClick={() => changeStyle({ highlight: !style.highlight })}>
          <Marker size={17} />
        </button>
      )}
      {writes(kind) && (
        <>
          <span>Font:</span>
          <FontPicker value={style.font} />
          <SizePicker value={style.fontSize} />
          <ColorButton label="Text color" value={style.textColor} onPick={(textColor) => textColor && changeStyle({ textColor })} />
          <button
            className="boxed choice"
            onClick={(event) => {
              const { left, bottom } = event.currentTarget.getBoundingClientRect();
              showMenu(left, bottom + 2, fontEntries(kind, style));
            }}
          >
            Style
            <Chevron size={13} />
          </button>
        </>
      )}
    </fieldset>
  );
}

export const segmented = (kind: MarkupKind) => SEGMENTED.has(kind);
