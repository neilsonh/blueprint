import { CaretRight, Check } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { canPaste, copy, cut, duplicate, paste } from "../state/clipboard";
import { changePages, copyPages, cutPages, insertPages, putMarkups, removeMarkups, setLabels, startReply } from "../state/documents";
import { activeDoc, get, selected, set, setSettings, type PageDialog } from "../state/store";
import { editText, follow, type Input } from "../state/tools";
import { copySnapshot, emailPages, exportPages, repairPdf, startReplace } from "../state/pageTools";
import { summaryPdf } from "../state/summary";
import { command, exportList, keysText, openLabels, reorder, runCommand } from "../state/commands";
import { boundsOf } from "../engine/geometry";
import { cutoutAt } from "../markup/cutouts";
import { textBoxIndex } from "../markup/edit";
import type { MarkupKind } from "../markup/types";
import { ICONS } from "./glyphs";

export type Entry = { label: string; run: () => void; disabled?: boolean; checked?: boolean; icon?: ReactNode; keys?: string; detail?: ReactNode; title?: string; entries?: Entry[] } | "-";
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
  const ask = (op: PageDialog) => () => set({ dialog: { kind: "pages", op, pages } });
  const within = (label: string, entries: [string, () => void][], disabled = false): Entry => ({ label, disabled, run: () => {}, entries: entries.map(([name, run]) => ({ label: name, run })) });
  const marked = doc.present.markups.some((markup) => pages.includes(markup.page));
  showMenu(x, y, [
    from("document.setup", () => set({ dialog: { kind: "setup", pages } })),
    from("measure.scale", () => set({ dialog: { kind: "scale", distance: null, pages } })),
    "-",
    { label: "Cut Pages", keys: "mod+x", run: () => void cutPages(pages), disabled: every },
    { label: "Copy Pages", keys: "mod+c", run: () => void copyPages(pages) },
    from("document.snapshot", () => void copySnapshot(pages[0]!)),
    { label: "Paste Pages", keys: "mod+v", run: () => void changePages({ kind: "paste", after: last, path: null }), disabled: !get().pagesCopied },
    "-",
    from("document.stamp", () => set({ dialog: { kind: "stamp", pages } })),
    "-",
    from("document.insertBlank", () => set({ dialog: { kind: "insert", after: last } }), { label: "Insert Blank Page…" }),
    from("document.insertPages", () => void insertPages(last), { label: "Insert Pages…" }),
    from("document.extract", ask("extract")),
    from("document.replace", () => void startReplace(pages)),
    from("document.delete", ask("delete"), { disabled: every }),
    from("document.rotate", ask("rotate")),
    from("document.number", () => set({ dialog: { kind: "number", pages } })),
    { label: "Rename Page Label", run: () => set({ dialog: { kind: "rename", page: pages[0]! } }) },
    from("document.labels", () => openLabels(pages)),
    { label: "Reset All Page Labels", run: () => setLabels(new Map(doc.pages.map((_, i) => [i + 1, String(i + 1)]))) },
    "-",
    from("document.ocr", () => set({ dialog: { kind: "ocr", pages } })),
    "-",
    within("Export Pages", [["PNG…", () => void exportPages(pages, "png")], ["JPEG…", () => void exportPages(pages, "jpg")], ["TIFF…", () => void exportPages(pages, "tiff")]]),
    from("file.email", () => void emailPages(pages), { label: "Email Pages…" }),
    from("file.print", () => set({ dialog: { kind: "print", pages } }), { label: "Print Pages…", keys: undefined }),
    "-",
    from("document.repair", () => void repairPdf()),
    from("document.flatten", ask("flatten"), { disabled: !marked }),
    within("Markup Summary", [["CSV…", () => void exportList(pages)], ["PDF…", () => void summaryPdf(pages)]], !marked),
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

export function openContextMenu(x: number, y: number, input: Pick<Input, "raw">) {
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
    ...(one && one.kind !== "link" ? [{ label: "Reply", run: () => startReply(one.id) }, "-" as const] : []),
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

function MenuList({ x, y, beside, entries, onBack }: { x: number; y: number; beside?: DOMRect; entries: Entry[]; onBack?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ index: number; box: DOMRect; keyed: boolean } | null>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    const { width, height } = menu.getBoundingClientRect();
    const left = beside && x + width > window.innerWidth - 4 ? beside.left - width : x;
    menu.style.left = `${Math.max(4, Math.min(left, window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - height - 4))}px`;
    if (!beside) menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    setOpen(null);
  }, [x, y, entries]);
  const step = (by: number) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + by + items.length) % items.length]?.focus();
  };
  const inner = open ? entries[open.index] : undefined;
  return (
    <>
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
          if (event.key === "ArrowLeft") onBack?.();
        }}
      >
        {entries.map((entry, i) => {
          if (entry === "-") return <div key={i} className="menu-line" />;
          const show = (button: HTMLElement, keyed: boolean) => setOpen(entry.entries ? { index: i, box: button.getBoundingClientRect(), keyed } : null);
          return (
            <button
              key={i}
              role="menuitem"
              className="menu-item"
              aria-checked={entry.checked}
              aria-haspopup={entry.entries ? "menu" : undefined}
              aria-expanded={entry.entries ? open?.index === i : undefined}
              title={entry.title}
              disabled={entry.disabled}
              onPointerEnter={(event) => {
                event.currentTarget.focus();
                show(event.currentTarget, false);
              }}
              onKeyDown={(event) => event.key === "ArrowRight" && show(event.currentTarget, true)}
              onClick={(event) => {
                if (entry.entries) return show(event.currentTarget, event.detail === 0);
                close();
                entry.run();
              }}
            >
              <span>{entry.checked ? <Check size={13} weight="bold" /> : entry.icon}</span>
              {entry.detail}
              {entry.label}
              {entry.keys && <kbd className="menu-keys">{keysText(entry.keys)}</kbd>}
              {entry.entries && <CaretRight className="menu-keys" />}
            </button>
          );
        })}
      </div>
      {open && inner && inner !== "-" && inner.entries && (
        <Focused key={open.index} on={open.keyed}>
          <MenuList
            x={open.box.right}
            y={open.box.top - 5}
            beside={open.box}
            entries={inner.entries}
            onBack={() => {
              ref.current?.querySelector<HTMLButtonElement>("[aria-expanded=true]")?.focus();
              setOpen(null);
            }}
          />
        </Focused>
      )}
    </>
  );
}

function Focused({ on, children }: { on: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => void (on && ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()), [on]);
  return <div ref={ref} className="menu-inner">{children}</div>;
}

export function ContextMenu() {
  const { x, y, entries } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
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
  return entries.length ? <div ref={ref} className="menu-inner"><MenuList x={x} y={y} entries={entries} /></div> : null;
}
