import { CaretDown, CaretLeft, CaretLineLeft, CaretLineRight, CaretRight, CheckFat, CircleHalf, ArrowCircleLeft, ArrowCircleRight, FileText, ListBullets, Magnet, X } from "@phosphor-icons/react";
import { Menubar } from "radix-ui";
import { Fragment, useEffect, useState } from "react";
import { mac, native } from "../bridge";
import { formatQuantity, quantityOf } from "../markup/measure";
import { LABELS } from "../markup/types";
import { command, keysText, MENUS, runCommand, TOOLBAR, type Command } from "../state/commands";
import { closeDoc, goToPage, openPath, showDoc } from "../state/documents";
import { activeDoc, activePage, get, isDirty, scaleOf, selected, set, setSettings, useSlice, useStore } from "../state/store";
import { setTool } from "../state/tools";
import { Beside, FitPage, FitWidth, Lone, Stacked } from "./glyphs";
import { showMenu } from "./ContextMenu";
import { StyleControls } from "./StyleControls";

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
                {ids.map((id, i) => (id === "-" ? <Menubar.Separator key={i} className="menu-line" /> : <MenuCommand key={id} item={command(id)} />))}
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
    </div>
  );
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

function MenuCommand({ item }: { item: Command }) {
  const ready = !item.ready || item.ready(get());
  const on = item.on?.(get());
  return (
    <Menubar.Item className="menu-item" disabled={!ready} onSelect={() => window.setTimeout(() => runCommand(item.id))}>
      <span>{on ? <CheckFat weight="fill" size={11} /> : item.icon && <item.icon size={16} />}</span>
      {item.label}
      {item.keys && <kbd className="menu-keys">{keysText(item.keys)}</kbd>}
    </Menubar.Item>
  );
}

function ToolButton({ id }: { id: string }) {
  const item = command(id);
  const ready = useStore((s) => !item.ready || item.ready(s));
  const on = useStore((s) => item.on?.(s) ?? false);
  const Glyph = item.icon!;
  return (
    <button
      className={`tool${item.measure ? " measure" : ""}`}
      aria-label={item.label}
      aria-pressed={item.on ? on : undefined}
      title={item.keys ? `${item.label} (${keysText(item.keys)})` : item.label}
      disabled={!ready}
      onClick={() => runCommand(id)}
      onDoubleClick={() => {
        const { tool } = get();
        if (tool.kind === "draw") setTool(tool, true);
      }}
    >
      <Glyph size={19} />
    </button>
  );
}

export function ToolBar() {
  return (
    <div className="tool-bar" role="toolbar" aria-label="Tools">
      {TOOLBAR.map((group, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="grip" />}
          {group.map((id) => (
            <ToolButton key={id} id={id} />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

export function PropertiesBar() {
  const s = useSlice((st) => {
    const doc = activeDoc(st);
    const chosen = selected(st);
    const tool = st.tool.kind === "draw" ? st.tool : null;
    const one = chosen.length === 1 ? chosen[0]! : null;
    const quantity = one && doc ? quantityOf(one, scaleOf(doc, one.page)?.feetPerPoint ?? null) : null;
    return { name: doc?.name, pages: doc?.pages.length, label: tool ? LABELS[tool.markup] : one ? one.subject : chosen.length ? `${chosen.length} markups` : null, quantity: quantity ? formatQuantity(quantity) : null };
  });
  return (
    <div className="properties-bar">
      {s.label ? (
        <>
          <strong className="properties-kind">{s.label}</strong>
          <StyleControls compact />
          {s.quantity && <span className="properties-quantity">{s.quantity}</span>}
        </>
      ) : s.name ? (
        <>
          <FileText size={18} />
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
              {isDirty(doc) && <i className="unsaved" aria-label="Unsaved changes" />}
              {doc.name.replace(/\.pdf$/i, "")}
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
  const wanted = text.trim().toLowerCase();
  if (!doc || !wanted) return false;
  const exact = doc.pages.findIndex((page) => page.label.toLowerCase() === wanted);
  const number = Number(wanted);
  const partial = doc.pages.findIndex((page) => page.label.toLowerCase().startsWith(wanted));
  const target = exact >= 0 ? exact + 1 : Number.isInteger(number) && number >= 1 && number <= doc.pages.length ? number : partial + 1;
  if (target < 1) return false;
  goToPage(target);
  return true;
}

function BarButton({ id, children }: { id: string; children: React.ReactNode }) {
  const item = command(id);
  const ready = useStore((s) => !item.ready || item.ready(s));
  const on = useStore((s) => item.on?.(s) ?? false);
  return (
    <button className="bar-button" aria-label={item.label} aria-pressed={item.on ? on : undefined} title={item.keys ? `${item.label} (${keysText(item.keys)})` : item.label} disabled={!ready} onClick={() => runCommand(id)}>
      {children}
    </button>
  );
}

const ICON = 17;

export function BottomBar() {
  const s = useSlice((st) => {
    const doc = activeDoc(st);
    const size = doc?.pages[activePage(st) - 1];
    return { scale: scaleOf(doc, activePage(st))?.label ?? "Scale Not Set", size: size ? `${(size.width / 72).toFixed(2)} x ${(size.height / 72).toFixed(2)} in` : "", has: !!doc };
  });
  const tool = (id: string) => {
    const Glyph = command(id).icon!;
    return (
      <BarButton id={id}>
        <Glyph size={ICON} />
      </BarButton>
    );
  };
  return (
    <div className="bottom-bar">
      <div className="bar-side">
        <BarButton id="view.single"><Lone size={ICON} /></BarButton>
        <BarButton id="view.splitVertical"><Beside size={ICON} /></BarButton>
        <BarButton id="view.splitHorizontal"><Stacked size={ICON} /></BarButton>
        <BarButton id="view.fitPage"><FitPage size={ICON} /></BarButton>
        <BarButton id="view.fitWidth"><FitWidth size={ICON} /></BarButton>
      </div>
      <div className="bar-middle">
        {tool("view.pan")}
        {tool("view.select")}
        {tool("view.selectText")}
        {tool("view.zoom")}
        <BarButton id="view.first"><CaretLineLeft size={ICON} /></BarButton>
        <BarButton id="view.previous"><CaretLeft size={ICON} /></BarButton>
        <PageField />
        <BarButton id="view.next"><CaretRight size={ICON} /></BarButton>
        <BarButton id="view.last"><CaretLineRight size={ICON} /></BarButton>
        <BarButton id="view.back"><ArrowCircleLeft size={ICON} /></BarButton>
        <BarButton id="view.forward"><ArrowCircleRight size={ICON} /></BarButton>
      </div>
      <div className="bar-side end">
        <BarButton id="view.snap"><Magnet size={ICON} /></BarButton>
        <BarButton id="view.dim"><CircleHalf size={ICON} /></BarButton>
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
      <ListBullets size={19} />
    </button>
  );
}
