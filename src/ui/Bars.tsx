import { CaretDown, CaretRight, Check, X } from "@phosphor-icons/react";
import { Menubar } from "radix-ui";
import { useEffect, useState } from "react";
import { mac, native, onMaximized, windowButtons, windows } from "../bridge";
import { findPage } from "../engine/pages";
import { amountsOf, formatQuantity, type Quantity } from "../markup/measure";
import { LABELS, type MarkupKind } from "../markup/types";
import { command, keysText, MENUS, runCommand, STAMP_ITEMS, TOOLBAR_MENU, TOOLBARS, type Command, type MenuEntry } from "../state/commands";
import { closeDoc, goToPage, openPath, showDoc } from "../state/documents";
import { activeDoc, activePage, get, isDirty, scaleOf, selected, set, setSettings, useSlice, useStore } from "../state/store";
import { setTool } from "../state/tools";
import { installUpdate } from "../state/updates";
import { Chevron, ICONS, ListLines, PageIcon } from "./glyphs";
import { addToChest, commandEntries, setAsDefault, showMenu } from "./ContextMenu";
import { StyleStrip, useStyleTarget } from "./StyleControls";

export function MenuBar() {
  const recents = useStore((s) => s.settings.recents);
  return (
    <div className={`menu-bar${native && mac ? " with-lights" : ""}`} data-tauri-drag-region>
      <Menubar.Root className="menus">
        {MENUS.map(([title, ids]) => (
          <Menubar.Menu key={title}>
            <Menubar.Trigger className="menu-title">{title}</Menubar.Trigger>
            <Menubar.Portal>
              <Menubar.Content className="menu" align="start" sideOffset={2} onCloseAutoFocus={(event) => event.preventDefault()}>
                <MenuEntries entries={ids} />
                {title === "File" && recents.length > 0 && (
                  <Menubar.Sub>
                    <Menubar.SubTrigger className="menu-item">
                      <span />
                      Open Recent
                      <CaretRight className="menu-keys" />
                    </Menubar.SubTrigger>
                    <Menubar.Portal>
                      <Menubar.SubContent className="menu">
                        {recents.slice(0, 12).map((path) => (
                          <Menubar.Item key={path} className="menu-item" title={path} onSelect={() => void openPath(path)}>
                            <span />
                            {fileName(path)}
                          </Menubar.Item>
                        ))}
                      </Menubar.SubContent>
                    </Menubar.Portal>
                  </Menubar.Sub>
                )}
              </Menubar.Content>
            </Menubar.Portal>
          </Menubar.Menu>
        ))}
      </Menubar.Root>
      <div className="menu-end">
        <UpdateButton />
        {windows && <WindowButtons />}
      </div>
    </div>
  );
}

function UpdateButton() {
  const update = useStore((s) => s.update);
  if (!update) return null;
  const label = update.ready ? "Restart to Update" : update.progress !== null ? `Downloading ${Math.round(update.progress * 100)}%` : `Update to ${update.version}`;
  return <button className="button primary small update" disabled={update.progress !== null && !update.ready} onClick={() => void installUpdate()}>{label}</button>;
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => onMaximized(setMaximized), []);
  const button = (label: string, drawing: string, run: () => void) => (
    <button className="window-button" aria-label={label} title={label} tabIndex={-1} onClick={run}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true"><path d={drawing} /></svg>
    </button>
  );
  return (
    <div className="window-buttons">
      {button("Minimize", "M0 5.5h10", windowButtons.minimize)}
      {maximized ? button("Restore", "M2.5 2.500v-2h7v7h-2M.5 2.500h7v7h-7z", windowButtons.maximize) : button("Maximize", "M.5.500h9v9h-9z", windowButtons.maximize)}
      {button("Close", "M.5.500l9 9M9.500.500l-9 9", windowButtons.close)}
    </div>
  );
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

function MenuEntries({ entries }: { entries: MenuEntry[] }) {
  return entries.map((entry, i) => {
    if (entry === "-") return <Menubar.Separator key={i} className="menu-line" />;
    if (typeof entry === "string") return <MenuCommand key={entry} item={command(entry)} />;
    const Glyph = entry.icon ? ICONS[entry.icon] : null;
    return (
      <Menubar.Sub key={entry.label}>
        <Menubar.SubTrigger className="menu-item">
          <span>{Glyph && <Glyph size={18} />}</span>
          {entry.label}
          <CaretRight className="menu-keys" />
        </Menubar.SubTrigger>
        <Menubar.Portal>
          <Menubar.SubContent className="menu">
            <MenuEntries entries={entry.entries} />
          </Menubar.SubContent>
        </Menubar.Portal>
      </Menubar.Sub>
    );
  });
}

function MenuCommand({ item }: { item: Command }) {
  const ready = !item.ready || item.ready(get());
  const on = item.on?.(get());
  const Glyph = ICONS[item.id];
  return (
    <Menubar.Item className="menu-item" disabled={!ready} title={item.later ? "Not built yet" : undefined} onSelect={() => window.setTimeout(() => runCommand(item.id))}>
      <span className={on && Glyph ? "on" : undefined}>{Glyph ? <Glyph size={18} /> : on && <Check weight="bold" size={13} />}</span>
      {item.label}
      {item.keys && <kbd className="menu-keys">{keysText(item.keys)}</kbd>}
    </Menubar.Item>
  );
}

const tip = (item: Command) => (item.later ? `${item.label} (not built yet)` : item.keys ? `${item.label} (${keysText(item.keys)})` : item.label);

function ToolButton({ id }: { id: string }) {
  const item = command(id);
  const ready = useStore((s) => !item.ready || item.ready(s));
  const on = useStore((s) => item.on?.(s) ?? false);
  const Glyph = ICONS[id]!;
  return (
    <>
      <button
        className="tool"
        aria-label={item.label}
        aria-pressed={item.on ? on : undefined}
        title={tip(item)}
        disabled={!ready}
        onClick={() => runCommand(id)}
        onDoubleClick={() => {
          const { tool } = get();
          if (tool.kind === "draw") setTool(tool, true);
        }}
      >
        <Glyph />
      </button>
      {id === "draw.stamp" && (
        <button
          className="tool-more"
          aria-label="Stamps"
          disabled={!ready}
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            showMenu(left - 24, bottom, commandEntries(STAMP_ITEMS.map((stamp) => stamp.id)));
          }}
        >
          <Chevron size={11} />
        </button>
      )}
    </>
  );
}

function dragToolbar(event: React.PointerEvent<HTMLElement>, name: string) {
  if (event.button !== 0 || get().settings.toolbarsLocked) return;
  const grip = event.currentTarget;
  grip.setPointerCapture(event.pointerId);
  const drag = (now: PointerEvent) => {
    const { toolbars } = get().settings;
    const from = toolbars.indexOf(name);
    for (const group of document.querySelectorAll<HTMLElement>(".tool-group")) {
      const at = toolbars.indexOf(group.dataset.name!);
      const { left, width } = group.getBoundingClientRect();
      if ((at < from && now.clientX < left + width / 2) || (at > from && now.clientX > left + width / 2)) {
        const rest = toolbars.filter((other) => other !== name);
        rest.splice(at, 0, name);
        return setSettings({ toolbars: rest });
      }
    }
  };
  const stop = () => {
    grip.removeEventListener("pointermove", drag);
    grip.removeEventListener("lostpointercapture", stop);
  };
  grip.addEventListener("pointermove", drag);
  grip.addEventListener("lostpointercapture", stop);
}

export function ToolBar() {
  const s = useSlice((st) => ({ toolbars: st.settings.toolbars, hidden: st.settings.hiddenTools, locked: st.settings.toolbarsLocked }));
  return (
    <div className="tool-bar" role="toolbar" aria-label="Tools" onContextMenu={(event) => showMenu(event.clientX, event.clientY, commandEntries(TOOLBAR_MENU))}>
      {s.toolbars.map((name) => {
        const ids = (TOOLBARS[name] ?? []).filter((id) => !s.hidden.includes(id));
        const shown = ids.filter((id, i) => id !== "|" || (i > 0 && ids[i - 1] !== "|" && i < ids.length - 1));
        if (!shown.some((id) => id !== "|")) return null;
        return (
          <div key={name} className="tool-group" data-name={name} role="group" aria-label={name}>
            <span className={`grip${s.locked ? " locked" : ""}`} title={name} onPointerDown={(event) => dragToolbar(event, name)} />
            {shown.map((id, i) => (id === "|" ? <span key={i} className="divider" /> : <ToolButton key={id} id={id} />))}
          </div>
        );
      })}
    </div>
  );
}

function KindButton({ kind, name }: { kind: MarkupKind; name: string }) {
  const Glyph = ICONS[`draw.${kind}`] ?? ICONS["draw.highlight"]!;
  const one = useStore((s) => s.selection.length > 0);
  return (
    <button
      className="boxed choice properties-kind"
      aria-label={name}
      title={name}
      onClick={(event) => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        showMenu(left, bottom + 2, [
          { label: "Set as Default", run: setAsDefault, disabled: !one },
          { label: "Add to Tool Chest", run: addToChest, disabled: !one },
          "-",
          { label: "Properties", run: () => setSettings({ right: "properties" }) },
        ]);
      }}
    >
      <Glyph size={18} />
      <Chevron size={13} />
    </button>
  );
}

function Totals() {
  const totals = useStore((s) => {
    const doc = activeDoc(s);
    const sums = new Map<string, number>();
    for (const markup of selected(s)) {
      for (const [name, value, unit] of amountsOf(markup, scaleOf(doc, markup.page))) sums.set(`${name}|${unit}`, (sums.get(`${name}|${unit}`) ?? 0) + value);
    }
    return [...sums].map(([key, value]) => `${key.split("|")[0]} = ${formatQuantity({ value, unit: key.split("|")[1] as Quantity["unit"] }, scaleOf(doc, activePage(s))?.precision)}`).join("\n");
  });
  const [picked, setPicked] = useState("");
  const lines = totals ? totals.split("\n") : [];
  if (!lines.length) return null;
  const shown = lines.find((line) => line.startsWith(`${picked} =`)) ?? lines[0]!;
  return (
    <>
      <span>Totals:</span>
      <button
        className="boxed choice properties-quantity"
        aria-label="Totals"
        onClick={(event) => {
          const { left, bottom } = event.currentTarget.getBoundingClientRect();
          showMenu(left, bottom + 2, lines.map((line) => ({ label: line, checked: line === shown, run: () => setPicked(line.split(" =")[0]!) })));
        }}
      >
        {shown}
        <Chevron size={13} />
      </button>
    </>
  );
}

export function PropertiesBar() {
  const { kind } = useStyleTarget();
  const s = useSlice((st) => {
    const doc = activeDoc(st);
    const chosen = selected(st);
    return { name: doc?.name, pages: doc?.pages.length, label: chosen.length > 1 ? `${chosen.length} markups` : chosen[0]?.subject };
  });
  return (
    <div className="properties-bar">
      {kind ? (
        <>
          <KindButton kind={kind} name={s.label ?? LABELS[kind]} />
          <StyleStrip />
          <Totals />
        </>
      ) : s.name ? (
        <>
          <span className="boxed page-badge"><PageIcon size={18} /></span>
          <span>
            <strong>Name:</strong> {s.name.replace(/\.pdf$/i, "")}
          </span>
          <span>
            <strong>Pages:</strong> {s.pages}
          </span>
        </>
      ) : null}
    </div>
  );
}

export function Tabs() {
  const s = useSlice((st) => ({ docs: st.docs, active: st.panes[st.focused]?.docId }));
  if (!s.docs.length) return null;
  return (
    <div className="tabs">
      <div className="tab-strip" role="tablist">
        {s.docs.map((doc) => (
          <div key={doc.id} className={`tab${doc.id === s.active ? " on" : ""}`} title={doc.path} onAuxClick={(event) => event.button === 1 && closeDoc(doc.id)}>
            <button role="tab" aria-selected={doc.id === s.active} onClick={() => showDoc(doc.id)}>
              <span className="tab-name">{doc.name.replace(/\.pdf$/i, "")}</span>
              {isDirty(doc) && <span className="unsaved" aria-label="Unsaved changes">*</span>}
            </button>
            <button className="tab-close" aria-label={`Close ${doc.name}`} onClick={() => closeDoc(doc.id)}>
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
      <button
        className="tab-list"
        aria-label="Open documents"
        onClick={(event) => {
          const { right, bottom } = event.currentTarget.getBoundingClientRect();
          showMenu(right, bottom, s.docs.map((doc) => ({ label: doc.name, run: () => showDoc(doc.id) })));
        }}
      >
        <CaretDown size={13} />
      </button>
    </div>
  );
}

function PageField() {
  const s = useSlice((st) => ({ page: activePage(st), label: activeDoc(st)?.pages[activePage(st) - 1]?.label ?? "", total: activeDoc(st)?.pages.length ?? 0 }));
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText(null), [s.page]);
  const shown = s.total ? (s.label === String(s.page) ? `${s.page} of ${s.total}` : `${s.label} (${s.page} of ${s.total})`) : "";
  return (
    <input
      className="page-field"
      aria-label="Page"
      disabled={!s.total}
      value={text ?? shown}
      onFocus={(event) => {
        setText(String(s.page));
        event.currentTarget.select();
      }}
      onClick={(event) => event.currentTarget.select()}
      onBlur={() => setText(null)}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") event.currentTarget.blur();
        if (event.key !== "Enter") return;
        event.currentTarget.blur();
        jumpTo(text ?? "");
      }}
    />
  );
}

export function jumpTo(text: string): boolean {
  const doc = activeDoc(get());
  const target = doc && findPage(doc.pages, text);
  if (!target) return false;
  goToPage(target);
  return true;
}

function BarButton({ id }: { id: string }) {
  const item = command(id);
  const ready = useStore((s) => !item.ready || item.ready(s));
  const on = useStore((s) => item.on?.(s) ?? false);
  const Glyph = ICONS[id]!;
  return (
    <button className="bar-button" aria-label={item.label} aria-pressed={item.on ? on && ready : undefined} title={item.keys ? `${item.label} (${keysText(item.keys)})` : item.label} disabled={!ready} onClick={() => runCommand(id)}>
      <Glyph size={18} />
    </button>
  );
}

const bar = (...ids: string[]) => ids.map((id) => <BarButton key={id} id={id} />);

export function BottomBar() {
  const s = useSlice((st) => {
    const doc = activeDoc(st);
    const size = doc?.pages[activePage(st) - 1];
    return { scale: scaleOf(doc, activePage(st))?.label ?? "Scale Not Set", size: size ? `${(size.width / 72).toFixed(2)} x ${(size.height / 72).toFixed(2)} in` : "", has: !!doc };
  });
  return (
    <div className="bottom-bar">
      <div className="bar-side">
        {bar("view.single", "view.splitVertical", "view.splitHorizontal")}
        <span className="divider" />
        {bar("view.fitPage", "view.fitWidth")}
      </div>
      <div className="bar-middle">
        {bar("view.pan", "view.select", "view.selectText", "view.zoom", "view.first", "view.previous")}
        <PageField />
        {bar("view.next", "view.last")}
        <span className="divider" />
        {bar("view.back", "view.forward")}
      </div>
      <div className="bar-side end">
        {bar("view.dim")}
        {s.has && (
          <>
            <button className="bar-text" title="Set the scale for this page" onClick={() => set({ dialog: { kind: "scale", distance: null } })}>
              {s.scale}
            </button>
            <span className="bar-text">{s.size}</span>
          </>
        )}
      </div>
    </div>
  );
}

export function ListToggle() {
  const open = useStore((s) => s.settings.listOpen);
  return (
    <button className="rail-button" aria-label="Markups List" aria-pressed={open} title={`Markups List (${keysText("alt+l")})`} onClick={() => setSettings({ listOpen: !open })}>
      <ListLines size={18} />
    </button>
  );
}
