import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { rectOf } from "../engine/geometry";
import { fitToText, textBoxIndex } from "../markup/edit";
import { FAMILIES, TEXT_MARGIN, textHeight } from "../markup/graphics";
import { labelPoint } from "../markup/measure";
import type { Markup } from "../markup/types";
import { finishEditing, onFinishEditing, putMarkups, removeMarkups } from "../state/documents";
import { activeDoc, get, set, useStore } from "../state/store";

export function InlineEditor({ pane, page }: { pane: number; page: number }) {
  const markup = useStore((s) => (s.focused === pane && s.editing ? activeDoc(s)?.present.markups.find((m) => m.id === s.editing && m.page === page) : undefined));
  return markup ? <Editor key={markup.id} markup={markup} /> : null;
}

function Editor({ markup }: { markup: Markup }) {
  const [text, setText] = useState(markup.text);
  const field = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(text);
  latest.current = text;

  useLayoutEffect(() => {
    const finish = () => {
      onFinishEditing(null);
      set({ editing: null });
      const current = activeDoc(get())?.present.markups.find((m) => m.id === markup.id);
      if (!current) return;
      const written = latest.current;
      if (!written.trim() && !current.text && (current.kind === "text" || current.kind === "dimension")) {
        if (current.kind === "text") removeMarkups([current.id]);
        return;
      }
      if (written !== current.text) putMarkups([fitToText({ ...current, text: written })]);
    };
    onFinishEditing(finish);
    return () => onFinishEditing(null);
  }, [markup.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      field.current?.focus({ preventScroll: true });
      field.current?.select();
    });
    return () => window.clearTimeout(timer);
  }, []);

  const { style } = markup;
  const index = textBoxIndex(markup);
  const middle = labelPoint(markup);
  const box = index === null ? { x: middle.x - 40, y: middle.y - style.fontSize, width: 80, height: style.fontSize * 2 } : rectOf(markup.points[index]!, markup.points[index + 1]!);
  return (
    <textarea
      ref={field}
      className="inline-editor"
      aria-label="Markup text"
      value={text}
      spellCheck={false}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          field.current?.blur();
        }
      }}
      onBlur={() => get().editing === markup.id && window.setTimeout(() => get().editing === markup.id && document.activeElement !== field.current && document.hasFocus() && finishEditing())}
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height: Math.max(box.height, textHeight(text, style, box.width)),
        padding: TEXT_MARGIN,
        fontFamily: FAMILIES[style.font],
        fontSize: style.fontSize,
        fontWeight: style.bold ? 700 : 400,
        fontStyle: style.italic ? "italic" : "normal",
        textAlign: style.align,
        textDecoration: [style.underline && "underline", style.strike && "line-through"].filter(Boolean).join(" ") || undefined,
        transform: markup.turned ? `rotate(${markup.turned}deg)` : undefined,
        transformOrigin: `${box.width / 2}px ${box.height / 2}px`,
        color: style.textColor,
      }}
    />
  );
}
