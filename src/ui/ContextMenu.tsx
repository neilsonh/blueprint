import { Check } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";
import { canPaste, copy, cut, duplicate, paste } from "../state/clipboard";
import { putMarkups, removeMarkups } from "../state/documents";
import { get, selected, setSettings } from "../state/store";
import { editText, type Input } from "../state/tools";
import { command, reorder, runCommand } from "../state/commands";
import { textBoxIndex } from "../markup/edit";

export type Entry = { label: string; run: () => void; disabled?: boolean; checked?: boolean; icon?: ReactNode; detail?: ReactNode; title?: string } | "-";
const useMenu = create<{ x: number; y: number; entries: Entry[] }>(() => ({ x: 0, y: 0, entries: [] }));
const close = () => useMenu.setState({ entries: [] });

export const showMenu = (x: number, y: number, entries: Entry[]) => useMenu.setState({ x, y, entries });

export const commandEntries = (ids: string[]): Entry[] =>
  ids.map((id) => {
    if (id === "-") return "-";
    const { label, on, ready, later, run } = command(id);
    return { label, checked: on?.(get()), disabled: ready && !ready(get()), title: later ? "Not built yet" : undefined, run };
  });

export function addToChest() {
  const { settings } = get();
  const made = selected(get()).map((m) => ({ id: crypto.randomUUID(), kind: m.kind, subject: m.subject, text: m.text, style: m.style, set: "mine" as const }));
  setSettings({ chest: [...settings.chest, ...made], left: "chest" });
}

export function setAsDefault() {
  const one = selected(get())[0];
  if (one) setSettings({ styles: { ...get().settings.styles, [one.kind]: one.style } });
}

export function openContextMenu(x: number, y: number, input: Input) {
  const chosen = selected(get());
  if (!chosen.length) {
    return showMenu(x, y, [
      { label: "Paste", run: () => paste(input.raw), disabled: !canPaste() },
      "-",
      { label: "Fit Page", run: () => runCommand("view.fitPage") },
      { label: "Fit Width", run: () => runCommand("view.fitWidth") },
      "-",
      { label: "Set Scale…", run: () => runCommand("measure.scale") },
      { label: "Previous View", run: () => runCommand("view.back"), disabled: !get().panes[get().focused]?.back.length },
    ]);
  }
  const locked = chosen.every((m) => m.locked);
  const one = chosen.length === 1 ? chosen[0]! : null;
  showMenu(x, y, [
    ...(one && textBoxIndex(one) !== null && !locked ? [{ label: "Edit Text", run: editText }, "-" as const] : []),
    { label: "Cut", run: cut, disabled: locked },
    { label: "Copy", run: copy },
    { label: "Duplicate", run: duplicate },
    { label: "Delete", run: () => removeMarkups(get().selection), disabled: locked },
    "-",
    { label: "Add to Tool Chest", run: addToChest },
    { label: "Set as Default", run: setAsDefault, disabled: !one },
    "-",
    { label: "Bring to Front", run: () => reorder(true) },
    { label: "Send to Back", run: () => reorder(false) },
    { label: locked ? "Unlock" : "Lock", run: () => putMarkups(chosen.map((m) => ({ ...m, locked: !locked }))) },
    "-",
    { label: "Properties", run: () => setSettings({ right: "properties" }) },
  ]);
}

export function ContextMenu() {
  const { x, y, entries } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y, entries]);
  useEffect(() => {
    if (!entries.length) return;
    const outside = (event: Event) => !(event.target instanceof Node && ref.current?.contains(event.target)) && close();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("blur", close);
    };
  }, [entries]);
  if (!entries.length) return null;
  const step = (by: number) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + by + items.length) % items.length]?.focus();
  };
  return (
    <div
      ref={ref}
      className="menu context"
      role="menu"
      style={{ left: x, top: y }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") close();
        if (event.key === "ArrowDown") step(1);
        if (event.key === "ArrowUp") step(-1);
      }}
    >
      {entries.map((entry, i) =>
        entry === "-" ? (
          <div key={i} className="menu-line" />
        ) : (
          <button
            key={i}
            role="menuitem"
            className="menu-item"
            aria-checked={entry.checked}
            title={entry.title}
            disabled={entry.disabled}
            onPointerEnter={(event) => event.currentTarget.focus()}
            onClick={() => {
              close();
              entry.run();
            }}
          >
            <span>{entry.checked ? <Check size={13} weight="bold" /> : entry.icon}</span>
            {entry.detail}
            {entry.label}
          </button>
        ),
      )}
    </div>
  );
}
