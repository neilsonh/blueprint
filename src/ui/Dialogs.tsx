import { Dialog } from "radix-ui";
import { useState } from "react";
import { calibrated, PRESETS } from "../engine/scale";
import { formatLength, parseLength } from "../engine/units";
import { COMMANDS, keysText } from "../state/commands";
import { setScale, settleUnsaved } from "../state/documents";
import { activeDoc, activePage, get, set, setSettings, useStore } from "../state/store";
import { setTool } from "../state/tools";
import { jumpTo } from "./Bars";

const close = () => set({ dialog: null });

function Shell({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content className={`dialog${wide ? " wide" : ""}`} aria-describedby={undefined} onKeyDown={(event) => event.stopPropagation()} onCloseAutoFocus={(event) => event.preventDefault()}>
          <Dialog.Title className="dialog-title">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ScaleDialog({ distance }: { distance: number | null }) {
  const [length, setLength] = useState("");
  const [preset, setPreset] = useState(activeDoc(get())?.present.scales[activePage(get())]?.label ?? "");
  const [all, setAll] = useState(false);
  const feet = parseLength(length);
  const chosen = PRESETS.find((p) => p.label === preset) ?? null;
  const scale = distance === null ? chosen : feet ? calibrated(distance, feet) : null;
  const apply = () => {
    const doc = activeDoc(get());
    if (!scale || !doc) return;
    setScale(all ? doc.pages.map((_, i) => i + 1) : [activePage(get())], scale);
    close();
    if (distance !== null) setTool({ kind: "pan" });
  };
  return (
    <Shell title={distance === null ? "Set Scale" : "Calibrate"}>
      <form onSubmit={(event) => { event.preventDefault(); apply(); }}>
        {distance === null ? (
          <label className="field">
            <span>Scale</span>
            <select autoFocus value={preset} onChange={(event) => setPreset(event.target.value)}>
              <option value="" disabled>Choose a scale</option>
              {PRESETS.map((p) => <option key={p.label}>{p.label}</option>)}
            </select>
          </label>
        ) : (
          <>
            <label className="field">
              <span>Actual length</span>
              <input autoFocus placeholder={'20\'-6"'} value={length} onChange={(event) => setLength(event.target.value)} />
            </label>
            <p className="hint">{length && !feet ? "Type a length like 20'-6\" or 20.5." : feet ? `${formatLength(feet)} between the two points.` : "How long is the line you just drew?"}</p>
          </>
        )}
        <label className="check"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />Apply to all pages</label>
        <div className="dialog-buttons">
          {distance === null && <button type="button" className="button" onClick={() => { close(); setTool({ kind: "calibrate" }); }}>Calibrate Instead</button>}
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary" disabled={!scale}>Set Scale</button>
        </div>
      </form>
    </Shell>
  );
}

function UnsavedDialog({ docIds, quitting }: { docIds: number[]; quitting: boolean }) {
  const names = get().docs.filter((doc) => docIds.includes(doc.id)).map((doc) => doc.name);
  return (
    <Shell title={names.length === 1 ? "Save changes?" : `Save changes to ${names.length} files?`}>
      <p className="dialog-text">{names.join(", ")} {names.length === 1 ? "has" : "have"} changes that aren't saved yet.</p>
      <div className="dialog-buttons">
        <button className="button" onClick={() => void settleUnsaved(false)}>Don't Save</button>
        <span className="spacer" />
        <button className="button" onClick={close}>Cancel</button>
        <button className="button primary" autoFocus onClick={() => void settleUnsaved(true)}>{quitting ? "Save and Quit" : "Save"}</button>
      </div>
    </Shell>
  );
}

function GoToDialog() {
  const [text, setText] = useState("");
  const [missed, setMissed] = useState(false);
  return (
    <Shell title="Go to Page">
      <form onSubmit={(event) => { event.preventDefault(); if (jumpTo(text)) close(); else setMissed(true); }}>
        <label className="field">
          <span>Page</span>
          <input autoFocus placeholder="A-201 or 14" value={text} onChange={(event) => { setText(event.target.value); setMissed(false); }} />
        </label>
        {missed && <p className="hint">No page has that number or label.</p>}
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary">Go</button>
        </div>
      </form>
    </Shell>
  );
}

function AuthorDialog() {
  const [name, setName] = useState(get().settings.author);
  return (
    <Shell title="Your Name on Markups">
      <form onSubmit={(event) => { event.preventDefault(); setSettings({ author: name.trim() }); close(); }}>
        <label className="field">
          <span>Author</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="dialog-buttons">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>Cancel</button>
          <button className="button primary">Save</button>
        </div>
      </form>
    </Shell>
  );
}

function ShortcutsDialog() {
  return (
    <Shell title="Keyboard Shortcuts" wide>
      <dl className="shortcuts">
        {COMMANDS.filter((c) => c.keys).map((c) => (
          <div key={c.id}>
            <dt>{c.measure ? `Measure ${c.label}` : c.label}</dt>
            <dd><kbd>{keysText(c.keys!)}</kbd></dd>
          </div>
        ))}
      </dl>
      <div className="dialog-buttons">
        <span className="spacer" />
        <button className="button primary" onClick={close}>Close</button>
      </div>
    </Shell>
  );
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.kind === "scale") return <ScaleDialog distance={dialog.distance} />;
  if (dialog.kind === "unsaved") return <UnsavedDialog {...dialog} />;
  if (dialog.kind === "goto") return <GoToDialog />;
  if (dialog.kind === "author") return <AuthorDialog />;
  return <ShortcutsDialog />;
}
