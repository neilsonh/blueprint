import { Check } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";
import { canPaste, copy, cut, duplicate, paste } from "../state/clipboard";
import { changePages, copyPages, cutPages, insertPages, putMarkups, removeMarkups, setLabels } from "../state/documents";
import { activeDoc, get, selected, set, setSettings, type PageDialog } from "../state/store";
import { editText, follow, type Input } from "../state/tools";
import { command, keysText, openLabels, reorder, runCommand } from "../state/commands";
import { boundsOf } from "../engine/geometry";
import { cutoutAt } from "../markup/cutouts";
import { textBoxIndex } from "../markup/edit";
import type { MarkupKind } from "../markup/types";
import { ICONS } from "./glyphs";

export type Entry = { label: string; run: () => void; disabled?: boolean; checked?: boolean; icon?: ReactNode; keys?: string; detail?: ReactNode; title?: string } | "-";
const useMenu = create<{ x: number; y: number; entries: Entry[] }>(() => ({ x: 0, y: 0, entries: [] }));
const close = () => useMenu.setState({ entries: [] });

export const showMenu = (x: number, y: number, entries: Entry[]) => useMenu.setState({ x, y, entries });

export const commandEntries = (ids: string[]): Entry[] =>
  ids.map((id) => {
    if (id === "-") return "-";
    const { label, on, ready, later, run } = command(id);
    return { label, checked: on?.(get()), disabled: ready && !ready(get()), title: later ? "Not built yet" : undefined, run };
  });

export function openPageMenu(x: number, y: number, pages: number[]) {
  const doc = activeDoc(get());
  if (!doc) return;
  const last = pages.at(-1)!;
  const every = pages.length >= doc.pages.length;
  const from = (id: string, run?: () => void, change: Partial<Exclude<Entry, "-">> = {}): Entry => {
    const { label, keys, later } = command(id);
    const Icon = ICONS[id];
    return { label, keys, icon: Icon && <Icon size={18} />, disabled: later, title: later ? "Not built yet" : undefined, run: run ?? (() => {}), ...change };
  };
  const unbuilt = (label: string, keys?: string): Entry => ({ label, keys, disabled: true, title: "Not built yet", run: () => {} });
  const ask = (op: PageDialog) => () => set({ dialog: { kind: "pages", op, pages } });
  const marked = doc.present.markups.some((markup) => pages.includes(markup.page));
  showMenu(x, y, [
    from("document.setup"),
    from("measure.scale", () => set({ dialog: { kind: "scale", distance: null, pages } })),
    "-",
    { label: "Cut Pages", keys: "mod+x", run: () => void cutPages(pages), disabled: every },
    { label: "Copy Pages", keys: "mod+c", run: () => void copyPages(pages) },
    unbuilt("Copy Page to Snapshot", "mod+alt+c"),
    { label: "Paste Pages", keys: "mod+v", run: () => void changePages({ kind: "paste", after: last, path: null }), disabled: !get().pagesCopied },
    "-",
    unbuilt("Apply Stamp…"),
    "-",
    from("document.insertBlank", () => set({ dialog: { kind: "insert", after: last } }), { label: "Insert Blank Page…" }),
    from("document.insertPages", () => void insertPages(last), { label: "Insert Pages…" }),
    from("document.extract", ask("extract")),
    from("document.replace"),
    from("document.delete", ask("delete"), { disabled: every }),
    from("document.rotate", ask("rotate")),
    from("document.number"),
    { label: "Rename Page Label", run: () => set({ dialog: { kind: "rename", page: pages[0]! } }) },
    from("document.labels", () => openLabels(pages)),
    { label: "Reset All Page Labels", run: () => setLabels(new Map(doc.pages.map((_, i) => [i + 1, String(i + 1)]))) },
    "-",
    from("document.ocr", () => set({ dialog: { kind: "ocr", pages } })),
    "-",
    unbuilt("Export Pages"),
    unbuilt("Email Pages…"),
    from("file.print", () => set({ dialog: { kind: "print", pages } }), { label: "Print Pages…", keys: undefined }),
    "-",
    unbuilt("Repair PDF"),
    from("document.flatten", ask("flatten"), { disabled: !marked }),
    unbuilt("Markup Summary"),
  ]);
}

const KEEPS = { has: (kind: MarkupKind) => kind !== "image" && kind !== "link" };

export function addToChest() {
  const { settings } = get();
  const made = selected(get()).filter((m) => KEEPS.has(m.kind)).map((m) => ({ id: crypto.randomUUID(), kind: m.kind, subject: m.subject, text: m.text, style: m.style, set: "mine" as const }));
  if (made.length) setSettings({ chest: [...settings.chest, ...made], left: "chest" });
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
  const inCutout = one ? cutoutAt(one, input.raw) : -1;
  const turn = (by: number) => {
    const box = boundsOf(one!.points);
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    putMarkups([{ ...one!, turns: ((one!.turns ?? 0) + by) % 4, points: [{ x: middle.x - box.height / 2, y: middle.y - box.width / 2 }, { x: middle.x + box.height / 2, y: middle.y + box.width / 2 }] }]);
  };
  const special: Entry[] = !one
    ? []
    : one.kind === "link"
      ? [{ label: "Open Link", run: () => follow(one.target!), disabled: !one.target?.url && !one.target?.page }, { label: "Edit Hyperlink…", run: editText, disabled: locked }, "-"]
      : one.kind === "image"
        ? [{ label: "Rotate Clockwise", run: () => turn(1), disabled: locked }, { label: "Rotate Counterclockwise", run: () => turn(3), disabled: locked }, "-"]
        : one.cutouts?.length
          ? [{ label: "Delete Cutout", run: () => putMarkups([{ ...one, cutouts: one.cutouts!.filter((_, i) => i !== inCutout) }]), disabled: locked || inCutout < 0 }, { label: "Delete All Cutouts", run: () => putMarkups([{ ...one, cutouts: [] }]), disabled: locked }, "-"]
          : [];
  showMenu(x, y, [
    ...special,
    ...(one && textBoxIndex(one) !== null && !locked ? [{ label: "Edit Text", run: editText }, "-" as const] : []),
    { label: "Cut", run: cut, disabled: locked },
    { label: "Copy", run: copy },
    { label: "Duplicate", run: duplicate },
    { label: "Delete", run: () => removeMarkups(get().selection), disabled: locked },
    "-",
    { label: "Add to Tool Chest", run: addToChest, disabled: chosen.every((m) => !KEEPS.has(m.kind)) },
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
            {entry.keys && <kbd className="menu-keys">{keysText(entry.keys)}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
