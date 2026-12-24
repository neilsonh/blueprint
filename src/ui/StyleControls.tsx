import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { Popover } from "radix-ui";
import { useRef, useState } from "react";
import { fitToText } from "../markup/edit";
import { ENDED, FILLABLE, MEASURES, SEGMENTED, TEXTUAL, type Align, type Ending, type FontName, type LineStyle, type MarkupKind, type MarkupStyle } from "../markup/types";
import { putMarkups } from "../state/documents";
import { get, selected, set, setSettings, styleFor, useSlice } from "../state/store";
import { showMenu } from "./ContextMenu";
import { Chevron, ICONS } from "./glyphs";

const COLORS = [
  "#ff0000", "#ff7f00", "#ffc000", "#ffff00", "#92d050", "#00a651", "#00b0f0", "#0070c0", "#002060", "#7030a0",
  "#ff66cc", "#c00000", "#996633", "#808000", "#008080", "#ffffff", "#d9d9d9", "#a6a6a6", "#595959", "#000000",
];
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
  const pending = useRef<string | null>(null);
  const pick = (color: string | null) => {
    onPick(color);
    setOpen(false);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && pending.current) onPick(pending.current);
        pending.current = null;
      }}
    >
      <Popover.Trigger className="boxed swatch-button" aria-label={label} title={label}>
        <span className={value ? "swatch" : "swatch empty"} style={value ? { background: value } : undefined} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="popover palette" sideOffset={4} align="start">
          {COLORS.map((color) => (
            <button key={color} className="swatch-button" aria-label={color} aria-pressed={color === value} onClick={() => pick(color)}>
              <span className="swatch" style={{ background: color }} />
            </button>
          ))}
          <label className="palette-custom">
            Custom
            <input type="color" defaultValue={value ?? "#ff0000"} onInput={(event) => (pending.current = event.currentTarget.value)} />
          </label>
          {none && (
            <button className="button small" onClick={() => pick(null)}>
              No fill
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type NumberProps = { label: string; value: number; min: number; max: number; step: number; digits?: number; suffix?: string; plain?: boolean; onChange: (value: number) => void };

export function NumberField({ label, value, min, max, step, digits = 0, suffix = "", plain = false, onChange }: NumberProps) {
  const [text, setText] = useState<string | null>(null);
  const put = (next: number) => onChange(Math.min(max, Math.max(min, Math.round(next * 10000) / 10000)));
  const commit = () => {
    const next = Number(text?.replace(suffix, ""));
    if (text?.trim() && Number.isFinite(next)) put(next);
    setText(null);
  };
  return (
    <span className={`boxed number${plain ? " plain" : ""}`}>
      {!plain && (
        <span className="spin">
          <button tabIndex={-1} aria-label={`${label} up`} onClick={() => put(value + step)}><CaretUp size={9} /></button>
          <button tabIndex={-1} aria-label={`${label} down`} onClick={() => put(value - step)}><CaretDown size={9} /></button>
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

export const fontEntries = (kind: MarkupKind, style: MarkupStyle) => [
  { label: "Bold", checked: style.bold, run: () => changeStyle({ bold: !style.bold }) },
  { label: "Italic", checked: style.italic, run: () => changeStyle({ italic: !style.italic }) },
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
