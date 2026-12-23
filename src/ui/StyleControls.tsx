import { TextAlignCenter, TextAlignLeft, TextAlignRight, TextB, TextItalic } from "@phosphor-icons/react";
import { Popover } from "radix-ui";
import { useRef, useState } from "react";
import { fitToText } from "../markup/edit";
import { FILLABLE, MEASURES, TEXTUAL, type Align, type FontName, type LineStyle, type MarkupKind, type MarkupStyle } from "../markup/types";
import { putMarkups } from "../state/documents";
import { get, selected, set, setSettings, styleFor, useSlice } from "../state/store";

const COLORS = [
  "#ff0000", "#ff7f00", "#ffc000", "#ffff00", "#92d050", "#00a651", "#00b0f0", "#0070c0", "#002060", "#7030a0",
  "#ff66cc", "#c00000", "#996633", "#808000", "#008080", "#ffffff", "#d9d9d9", "#a6a6a6", "#595959", "#000000",
];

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
      <Popover.Trigger className="swatch-button" aria-label={label} title={label}>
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

export function NumberField({ label, value, min, max, step, suffix, onChange }: { label: string; value: number; min: number; max: number; step: number; suffix?: string; onChange: (value: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const next = Number(text);
    if (text !== null && text.trim() && Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
    setText(null);
  };
  return (
    <span className="number">
      <input
        aria-label={label}
        title={label}
        inputMode="decimal"
        value={text ?? String(Math.round(value * 100) / 100)}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") commit();
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onChange(Math.min(max, Math.max(min, value + (event.key === "ArrowUp" ? step : -step))));
          }
        }}
      />
      {suffix && <span>{suffix}</span>}
    </span>
  );
}

const writes = (kind: MarkupKind) => TEXTUAL.has(kind) || MEASURES.has(kind);

export function StyleControls({ compact = false }: { compact?: boolean }) {
  const { kind, style, locked } = useStyleTarget();
  if (!kind || !style) return null;
  const row = (label: string, control: React.ReactNode) => (compact ? <span className="strip-item" key={label}><span>{label}</span>{control}</span> : <div className="field" key={label}><span>{label}</span>{control}</div>);
  return (
    <fieldset className={compact ? "strip" : "fields"} disabled={locked}>
      {row("Color", <ColorButton label="Color" value={style.color} onPick={(color) => color && changeStyle({ color, ...(MEASURES.has(kind) ? { textColor: color } : {}) })} />)}
      {FILLABLE.has(kind) && row("Fill", <ColorButton label="Fill color" value={style.fill} none onPick={(fill) => changeStyle({ fill })} />)}
      {FILLABLE.has(kind) && style.fill && row("Fill Opacity", <NumberField label="Fill opacity" value={style.fillOpacity * 100} min={0} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ fillOpacity: v / 100 })} />)}
      {kind !== "texthighlight" && kind !== "count" && row("Width", <NumberField label="Line width" value={style.lineWidth} min={0} max={48} step={0.5} suffix="pt" onChange={(lineWidth) => changeStyle({ lineWidth })} />)}
      {kind !== "texthighlight" && kind !== "count" && kind !== "highlight" && row("Style",
        <select aria-label="Line style" value={style.lineStyle} onChange={(event) => changeStyle({ lineStyle: event.target.value as LineStyle })}>
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
          <option value="dotted">Dotted</option>
          <option value="dashdot">Dash dot</option>
        </select>,
      )}
      {row("Opacity", <NumberField label="Opacity" value={style.opacity * 100} min={5} max={100} step={5} suffix="%" onChange={(v) => changeStyle({ opacity: v / 100 })} />)}
      {writes(kind) && row("Font",
        <span className="group">
          <select aria-label="Font" value={style.font} onChange={(event) => changeStyle({ font: event.target.value as FontName })}>
            <option>Helvetica</option>
            <option>Times</option>
            <option>Courier</option>
          </select>
          <NumberField label="Font size" value={style.fontSize} min={2} max={400} step={1} onChange={(fontSize) => changeStyle({ fontSize })} />
          <ColorButton label="Text color" value={style.textColor} onPick={(textColor) => textColor && changeStyle({ textColor })} />
        </span>,
      )}
      {TEXTUAL.has(kind) && row("Text",
        <span className="group">
          <button className="toggle" aria-label="Bold" aria-pressed={style.bold} onClick={() => changeStyle({ bold: !style.bold })}><TextB size={15} /></button>
          <button className="toggle" aria-label="Italic" aria-pressed={style.italic} onClick={() => changeStyle({ italic: !style.italic })}><TextItalic size={15} /></button>
          {([["left", TextAlignLeft], ["center", TextAlignCenter], ["right", TextAlignRight]] as [Align, typeof TextAlignLeft][]).map(([align, Glyph]) => (
            <button key={align} className="toggle" aria-label={`Align ${align}`} aria-pressed={style.align === align} onClick={() => changeStyle({ align })}><Glyph size={15} /></button>
          ))}
        </span>,
      )}
    </fieldset>
  );
}
