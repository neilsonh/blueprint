import { X } from "@phosphor-icons/react";
import { useEffect } from "react";
import { backend, onFiles, onQuit, quit } from "./bridge";
import { warmUp } from "./engine/renderer";
import { commandFor, runCommand } from "./state/commands";
import { allSaved, openPath, openPaths } from "./state/documents";
import { lookForLost, settled, settling, watchRecovery } from "./state/recovery";
import { get, set, setSettings, useSlice } from "./state/store";
import { cancelStep, finishDraft, pastePicture } from "./state/tools";
import { lookForUpdate } from "./state/updates";
import { BottomBar, fileName, MenuBar, PropertiesBar, Tabs, ToolBar } from "./ui/Bars";
import { ContextMenu } from "./ui/ContextMenu";
import { Dialogs } from "./ui/Dialogs";
import { LeftPanels, LeftRail } from "./ui/LeftPanels";
import { MarkupsList } from "./ui/MarkupsList";
import { RightPanels, RightRail } from "./ui/RightPanels";
import { Viewer } from "./ui/Viewer";

const typing = (target: EventTarget | null) => target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && !["checkbox", "range", "color"].includes(target.type));
const TYPING_KEEPS = new Set(["edit.undo", "edit.redo", "edit.cut", "edit.copy", "edit.paste", "edit.selectAll", "edit.delete"]);

function onKey(event: KeyboardEvent) {
  if (get().dialog) return;
  if (event.key === "Escape") return event.defaultPrevented ? undefined : cancelStep();
  if (event.key === "Enter" && get().draft && !typing(event.target)) return finishDraft();
  const command = commandFor(event);
  if (!command) return;
  if (typing(event.target) && (!(event.metaKey || event.ctrlKey) || TYPING_KEEPS.has(command.id))) return;
  if (command.id === "edit.paste") return;
  event.preventDefault();
  if (!event.repeat || /^(view\.(next|previous|zoomIn|zoomOut)|edit\.(undo|redo)|tools\.)/.test(command.id)) runCommand(command.id);
}

function onPaste(event: ClipboardEvent) {
  if (get().dialog || typing(event.target)) return;
  const picture = [...(event.clipboardData?.files ?? [])].find((file) => file.type.startsWith("image/"));
  if (picture) void pastePicture(picture);
  else runCommand("edit.paste");
}

function closing(): boolean {
  if (!allSaved("quit")) return false;
  if (!settling()) return true;
  void settled().then(quit);
  return false;
}

const RECHECK_MS = 6 * 60 * 60 * 1000;

function Start() {
  const recents = useSlice((s) => s.settings.recents);
  return (
    <div className="start">
      <button className="button primary" onClick={() => runCommand("file.open")}>Open PDF…</button>
      <p>Or drop a PDF anywhere in this window.</p>
      {recents.length > 0 && (
        <div className="start-recents">
          <h2>Recents</h2>
          {recents.slice(0, 8).map((path) => (
            <button key={path} className="row" title={path} onClick={() => void openPath(path)}>
              {fileName(path)}
              <small>{path.slice(0, -fileName(path).length - 1)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function App() {
  const s = useSlice((st) => ({ any: st.docs.length > 0, split: st.split, notice: st.notice, busy: st.busy, boxing: st.tool.kind === "region", dropping: st.dropping }));
  useEffect(() => {
    warmUp();
    const { reopen } = get().settings;
    if (reopen.length) setSettings({ reopen: [] });
    void backend.requested().then((paths) => openPaths([...reopen, ...paths])).then(lookForLost, lookForLost);
    void lookForUpdate(false);
    const rechecking = window.setInterval(() => void lookForUpdate(false), RECHECK_MS);
    if (!get().settings.author) void backend.user().then((author) => setSettings({ author }), () => {});
    const stops = [watchRecovery(), onFiles((paths) => void openPaths(paths), (dropping) => get().dropping !== dropping && set({ dropping })), onQuit(closing)];
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      stops.forEach((stop) => stop());
      window.clearInterval(rechecking);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
  return (
    <div className="app" onContextMenu={(event) => event.preventDefault()}>
      <MenuBar />
      <ToolBar />
      <PropertiesBar />
      <div className="workspace">
        <div className="stack">
          <div className="upper">
            <LeftRail />
            <LeftPanels />
            <main className="center">
              <Tabs />
              <div className={`panes ${s.split}`}>
                {s.any ? (
                  <>
                    <Viewer pane={0} />
                    {s.split !== "none" && <Viewer pane={1} />}
                  </>
                ) : (
                  <Start />
                )}
                {s.notice && (
                  <div className="notice" role="alert">
                    {s.notice}
                    <button className="toggle" aria-label="Dismiss" onClick={() => set({ notice: null })}><X size={14} /></button>
                  </div>
                )}
                {s.boxing && !s.notice && <div className="busy" role="status">Draw a box around the sheet number or name. Press Esc to go back.</div>}
                {s.busy && <div className="busy" role="status">{s.busy}</div>}
              </div>
              <BottomBar />
            </main>
          </div>
          <MarkupsList />
        </div>
        <RightPanels />
        <RightRail />
      </div>
      {s.dropping && <div className="drop">Drop to open</div>}
      <ContextMenu />
      <Dialogs />
    </div>
  );
}
